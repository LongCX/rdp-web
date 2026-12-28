//! The same bridge over WebTransport (QUIC, so UDP), which recovers from lost packets faster than
//! the TCP connection below a WebSocket.
//!
//! `tailscale serve` can't forward it, so this listens itself, on the Tailscale address only. The
//! page asks for a ticket over HTTPS first: whoever can't open the page can't connect here either.
//! The page also learns the certificate's hash that way, so no public certificate is needed.

use crate::{bridge, congestion, sessions::Session};
use serde::Serialize;
use std::{
    collections::HashMap,
    io,
    net::{IpAddr, SocketAddr, UdpSocket},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::time::timeout;
use wtransport::{Endpoint, Identity, ServerConfig, config::QuicTransportConfig, endpoint::endpoint_side::Server};

pub const PORT: u16 = 8443;
const TICKET: Duration = Duration::from_secs(20);
/// Browsers accept at most 14 days for a certificate known by its hash.
const CERTIFICATE_DAYS: u32 = 13;
const RENEW: Duration = Duration::from_secs(6 * 24 * 3600);

pub struct Udp {
    fixed: Option<SocketAddr>,
    open: Mutex<Option<Open>>,
    tickets: Mutex<HashMap<String, (Instant, Session)>>,
}

struct Open {
    address: SocketAddr,
    endpoint: Arc<Endpoint<Server>>,
    hash: Vec<u8>,
    made: Instant,
}

#[derive(Serialize)]
pub struct Ticket {
    url: String,
    hash: Vec<u8>,
}

impl Udp {
    pub fn new(fixed: Option<SocketAddr>) -> Arc<Self> {
        Arc::new(Self {
            fixed,
            open: Mutex::default(),
            tickets: Mutex::default(),
        })
    }

    /// Where to listen: as configured, or on this machine's Tailscale address while it has one.
    pub fn address(&self) -> Option<SocketAddr> {
        self.fixed
            .or_else(|| tailscale_address().map(|ip| SocketAddr::new(ip, PORT)))
    }

    pub fn ticket(self: &Arc<Self>, mut session: Session) -> Option<Ticket> {
        let address = self.address()?;
        let (address, hash) = self.listen(address).map_err(|e| eprintln!("udp {address}: {e}")).ok()?;
        let mut random = [0; 16];
        getrandom::fill(&mut random).ok()?;
        let name: String = random.iter().map(|b| format!("{b:02x}")).collect();
        let mut tickets = self.tickets.lock().unwrap();
        tickets.retain(|_, (made, _)| made.elapsed() < TICKET);
        session.who += " (udp)";
        let url = format!("https://{address}/{name}");
        tickets.insert(name, (Instant::now(), session));
        Some(Ticket { url, hash })
    }

    /// Returns the address in use and the certificate's hash.
    fn listen(self: &Arc<Self>, address: SocketAddr) -> io::Result<(SocketAddr, Vec<u8>)> {
        let mut open = self.open.lock().unwrap();
        if let Some(o) = open.as_mut().filter(|o| o.address == address) {
            if o.made.elapsed() > RENEW {
                let (config, hash) = server(address)?;
                o.endpoint.reload_config(config, false)?; // running sessions go on
                (o.hash, o.made) = (hash, Instant::now());
            }
            return Ok((o.endpoint.local_addr()?, o.hash.clone()));
        }
        let (config, hash) = server(address)?;
        let endpoint = Arc::new(Endpoint::server(config)?);
        let local = endpoint.local_addr()?;
        println!("listening on udp {local}");
        tokio::spawn(accept(self.clone(), endpoint.clone()));
        if let Some(old) = open.replace(Open {
            address,
            endpoint,
            hash: hash.clone(),
            made: Instant::now(),
        }) {
            old.endpoint.close(0u32.into(), b"address changed");
        }
        Ok((local, hash))
    }

    async fn session(&self, incoming: wtransport::endpoint::IncomingSession) -> Option<()> {
        // connecting to the machine is part of this: the page falls back to its WebSocket, which
        // then reports what is wrong
        let request = timeout(TICKET, incoming).await.ok()?.ok()?;
        let ticket = self
            .tickets
            .lock()
            .unwrap()
            .remove(request.path().trim_start_matches('/'));
        let Some((_, session)) = ticket.filter(|(made, _)| made.elapsed() < TICKET) else {
            request.forbidden().await;
            return None;
        };
        let Some(tcp) = bridge::connect(&session.machine, &session.who).await.ok() else {
            request.not_found().await;
            return None;
        };
        let connection = request.accept().await.ok()?;
        bridge::finish(&session, async {
            let (to_page, from_page) = timeout(TICKET, connection.accept_bi())
                .await?
                .map_err(io::Error::other)?;
            bridge::copy_stream(from_page, to_page, tcp).await
        })
        .await;
        Some(())
    }
}

async fn accept(udp: Arc<Udp>, endpoint: Arc<Endpoint<Server>>) {
    loop {
        let incoming = endpoint.accept().await;
        if endpoint.local_addr().is_err() {
            return;
        }
        let udp = udp.clone();
        tokio::spawn(async move { udp.session(incoming).await });
    }
}

fn server(address: SocketAddr) -> io::Result<(ServerConfig, Vec<u8>)> {
    let identity = Identity::self_signed_builder()
        .subject_alt_names([address.ip().to_string()])
        .from_now_utc()
        .validity_days(CERTIFICATE_DAYS)
        .build()
        .map_err(io::Error::other)?;
    let hash = identity.certificate_chain().as_slice()[0].hash().as_ref().to_vec();
    let mut transport = QuicTransportConfig::default();
    transport.congestion_controller_factory(Arc::new(congestion::Config));
    transport.max_idle_timeout(Some(Duration::from_secs(60).try_into().unwrap()));
    transport.keep_alive_interval(Some(Duration::from_secs(10)));
    let config = ServerConfig::builder()
        .with_bind_address(address)
        .with_custom_transport(identity, transport)
        .build();
    Ok((config, hash))
}

/// The address that packets to Tailscale's own DNS server would leave from; nothing is sent.
fn tailscale_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("100.100.100.100:53").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    is_tailscale(ip).then_some(ip)
}

/// 100.64.0.0/10
fn is_tailscale(ip: IpAddr) -> bool {
    matches!(ip, IpAddr::V4(v4) if v4.octets()[0] == 100 && v4.octets()[1] & 0xc0 == 64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_tailscale_addresses() {
        for (ip, expected) in [
            ("100.64.0.1", true),
            ("100.127.255.255", true),
            ("100.128.0.1", false),
            ("192.168.1.2", false),
            ("8.8.8.8", false),
        ] {
            assert_eq!(is_tailscale(ip.parse().unwrap()), expected, "{ip}");
        }
    }
}
