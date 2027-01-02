//! Finds out whether Remote Desktop answers at an address, and what the computer there is called.

use rustls::{
    ClientConfig, ClientConnection, DigitallySignedStruct, SignatureScheme,
    client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    crypto::CryptoProvider,
    pki_types::{CertificateDer, ServerName, UnixTime},
};
use std::{
    io::{self, Read, Write},
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream},
    sync::{Arc, OnceLock},
    time::{Duration, Instant},
};
use tokio::{net::UdpSocket, time::timeout};
use x509_parser::prelude::{FromDer, X509Certificate};

/// The first message of RDP (MS-RDPBCGR 2.2.1.1): TLS is wanted, with a password check before the desktop or without.
const HELLO: [u8; 19] = [3, 0, 0, 19, 14, 0xe0, 0, 0, 0, 0, 0, 1, 0, 8, 0, 3, 0, 0, 0];
const NAME_PATIENCE: Duration = Duration::from_millis(800);

/// What answers at an address.
#[derive(Debug, PartialEq)]
pub enum Answer {
    /// Remote Desktop, with its certificate if it has one.
    Desktop(Option<Vec<u8>>),
    /// Nothing is said, or there is no connection any more. Some servers keep everybody waiting while they are in use.
    Silence,
    SomethingElse,
}

/// Goes as far as the server's certificate; nobody signs in. Also tells how many ms it took to connect.
/// `patience`: for each step, and twice as long for all of them.
pub async fn ask(address: SocketAddr, patience: Duration) -> (Answer, Option<u32>) {
    let steps = tokio::task::spawn_blocking(move || {
        let start = Instant::now();
        let Ok(tcp) = TcpStream::connect_timeout(&address, patience) else {
            return (Answer::Silence, None);
        };
        let ms = start.elapsed().as_millis() as u32;
        (hello(tcp, patience).unwrap_or(Answer::Silence), Some(ms))
    });
    match timeout(patience * 2, steps).await {
        Ok(Ok(answer)) => answer,
        _ => (Answer::Silence, None),
    }
}

fn hello(mut tcp: TcpStream, patience: Duration) -> io::Result<Answer> {
    tcp.set_read_timeout(Some(patience))?;
    tcp.set_write_timeout(Some(patience))?;
    tcp.write_all(&HELLO)?;
    let mut head = [0; 4];
    tcp.read_exact(&mut head)?;
    let size = usize::from(u16::from_be_bytes([head[2], head[3]]));
    if head[..2] != [3, 0] || !(11..=64).contains(&size) {
        return Ok(Answer::SomethingElse);
    }
    let mut confirm = vec![0; size - 4];
    tcp.read_exact(&mut confirm)?;
    if confirm[1] != 0xd0 {
        return Ok(Answer::SomethingElse);
    }
    // a refusal has another type than 2, and a very old server says nothing of the kind
    let takes_tls = confirm.get(7) == Some(&2) && confirm.get(11).is_some_and(|protocol| *protocol != 0);
    Ok(Answer::Desktop(takes_tls.then(|| certificate(&mut tcp)).flatten()))
}

/// Leaves in the middle of the handshake, as soon as the certificate is there. Some servers take a client that leaves
/// after it for somebody with a wrong password, and lock the door after a few of these.
fn certificate(tcp: &mut TcpStream) -> Option<Vec<u8>> {
    let note = Arc::new(Note::default());
    let config = ClientConfig::builder_with_provider(Arc::new(ciphers()))
        .with_safe_default_protocol_versions()
        .expect("ring has ciphers for both")
        .dangerous()
        .with_custom_certificate_verifier(note.clone())
        .with_no_client_auth();
    let server = ServerName::from(tcp.peer_addr().ok()?.ip());
    let mut tls = ClientConnection::new(Arc::new(config), server).ok()?;
    loop {
        while tls.wants_write() {
            tls.write_tls(tcp).ok()?;
        }
        // an error is what the refusal leads to
        if tls.read_tls(tcp).ok()? == 0 || tls.process_new_packets().is_err() {
            return note.0.get().cloned();
        }
    }
}

#[expect(
    deprecated,
    reason = "it can't keep secrets from quantum computers, but none are sent here"
)]
fn ciphers() -> CryptoProvider {
    rustls::crypto::ring::default_provider()
}

/// Takes the certificate down and refuses it, whatever it is, because nothing else is wanted. The browser sees the
/// certificate for itself before it sends a password, and asks its user about a new one.
#[derive(Debug, Default)]
struct Note(OnceLock<Vec<u8>>);

impl Note {
    fn refuse<T>() -> Result<T, rustls::Error> {
        Err(rustls::Error::General("seen enough".into()))
    }
}

impl ServerCertVerifier for Note {
    fn verify_server_cert(
        &self,
        certificate: &CertificateDer,
        _: &[CertificateDer],
        _: &ServerName,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        let _ = self.0.set(certificate.to_vec());
        Self::refuse()
    }

    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Self::refuse()
    }

    fn verify_tls13_signature(
        &self,
        _: &[u8],
        _: &CertificateDer,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Self::refuse()
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        ciphers().signature_verification_algorithms.supported_schemes()
    }
}

/// Windows puts the computer's name into the certificate.
pub fn name_in(certificate: &[u8]) -> Option<String> {
    let (_, certificate) = X509Certificate::from_der(certificate).ok()?;
    let name = certificate.subject().iter_common_name().next()?.as_str().ok()?;
    Some(name.to_owned())
}

/// The computer's own name, without the domain it is in. None if it tells nobody apart.
pub fn worth_showing(name: &str) -> Option<String> {
    let name = name.trim();
    if name.parse::<IpAddr>().is_ok() || name.contains(char::is_control) {
        return None;
    }
    let own = name.split('.').next().unwrap_or(name);
    // what programs write into the certificates that they make for themselves
    let anybody = ["", "localhost", "lamco-rdp-server"];
    (!anybody.contains(&own)).then(|| own.to_owned())
}

/// Asks what an address is called: a router or another DNS server, or at port 5353 the computer itself.
pub async fn name_from(server: SocketAddr, address: Ipv4Addr) -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").await.ok()?;
    socket.connect(server).await.ok()?;
    let mut id = [0; 2];
    getrandom::fill(&mut id).ok()?;
    let mut question = vec![id[0], id[1], 1, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    let [a, b, c, d] = address.octets().map(|n| n.to_string());
    for label in [&d, &c, &b, &a, "in-addr", "arpa"] {
        question.push(label.len() as u8);
        question.extend(label.bytes());
    }
    question.extend([0, 0, 12, 0, 1]); // the end, PTR, of the internet
    socket.send(&question).await.ok()?;
    let answer = async {
        let mut answer = [0; 1500];
        loop {
            let n = socket.recv(&mut answer).await.ok()?;
            if n >= question.len() && answer[..2] == id && answer[2] & 0x80 != 0 {
                return pointer_in(&answer[..n], question.len());
            }
        }
    };
    timeout(NAME_PATIENCE, answer).await.ok()?
}

/// The name in the first record that is one, of those after `at`.
fn pointer_in(answer: &[u8], mut at: usize) -> Option<String> {
    let number = |at: usize| Some(u16::from_be_bytes([*answer.get(at)?, *answer.get(at + 1)?]));
    for _ in 0..number(6)? {
        let (_, after) = name_at(answer, at)?;
        let (kind, size) = (number(after)?, number(after + 8)?);
        if kind == 12 {
            return Some(name_at(answer, after + 10)?.0);
        }
        at = after + 10 + usize::from(size);
    }
    None
}

/// A name, and where the bytes after it begin. Its end may be written elsewhere in the message.
fn name_at(message: &[u8], mut at: usize) -> Option<(String, usize)> {
    let (mut labels, mut after) = (Vec::new(), None);
    for _ in 0..128 {
        match *message.get(at)? {
            0 => return Some((labels.join("."), after.unwrap_or(at + 1))),
            size @ 1..64 => {
                let label = message.get(at + 1..at + 1 + usize::from(size))?;
                labels.push(String::from_utf8_lossy(label).into_owned());
                at += 1 + usize::from(size);
            }
            high @ 192.. => {
                after.get_or_insert(at + 2);
                at = usize::from(high & 63) << 8 | usize::from(*message.get(at + 1)?);
            }
            _ => return None,
        }
    }
    None
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use rustls::{ServerConfig, ServerConnection, pki_types::PrivateKeyDer};
    use std::{
        net::TcpListener,
        sync::mpsc::{Receiver, channel},
        thread,
    };

    /// How a pretended server behaves once somebody has connected.
    #[derive(Clone, Copy, Debug, PartialEq)]
    pub enum Kind {
        /// With a certificate of this name
        Desktop(&'static str),
        WithoutTls,
        Silent,
        /// Never ends its answer
        Drips,
        ClosesAtOnce,
        WebServer,
    }

    /// A Remote Desktop server as far as it is asked here. Tells of each client with TLS whether it has finished the
    /// handshake.
    pub fn serve(
        listener: TcpListener,
        kind: Kind,
        versions: &'static [&'static rustls::SupportedProtocolVersion],
    ) -> Receiver<bool> {
        let (finished, clients) = channel();
        let config = if let Kind::Desktop(name) = kind {
            let mut params = rcgen::CertificateParams::default();
            params.distinguished_name.push(rcgen::DnType::CommonName, name);
            let key = rcgen::KeyPair::generate().unwrap();
            let certificate = params.self_signed(&key).unwrap().der().clone();
            let key = PrivateKeyDer::try_from(key.serialize_der()).unwrap();
            let config = ServerConfig::builder_with_provider(Arc::new(ciphers()))
                .with_protocol_versions(versions)
                .unwrap()
                .with_no_client_auth()
                .with_single_cert(vec![certificate], key)
                .unwrap();
            Some(Arc::new(config))
        } else {
            None
        };
        thread::spawn(move || {
            let mut kept = Vec::new();
            while let Ok((mut tcp, _)) = listener.accept() {
                let mut request = [0; 19];
                if kind == Kind::ClosesAtOnce || tcp.read_exact(&mut request).is_err() {
                    continue;
                }
                assert_eq!(request[..7], [3, 0, 0, 19, 14, 0xe0, 0]);
                assert_eq!(
                    request[11..],
                    [1, 0, 8, 0, 3, 0, 0, 0],
                    "TLS, with or without a password check before"
                );
                match kind {
                    Kind::Silent => kept.push(tcp),
                    Kind::Drips => {
                        let _ = tcp.write_all(&[3, 0, 0, 64]);
                        while tcp.write_all(&[0]).is_ok() {
                            thread::sleep(Duration::from_millis(20));
                        }
                    }
                    Kind::WebServer => drop(tcp.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n")),
                    Kind::WithoutTls => drop(tcp.write_all(&[3, 0, 0, 11, 6, 0xd0, 0, 0, 0x12, 0x34, 0])),
                    _ => {
                        let confirm = [3, 0, 0, 19, 14, 0xd0, 0, 0, 0x12, 0x34, 0, 2, 0, 8, 0, 1, 0, 0, 0];
                        tcp.write_all(&confirm).unwrap();
                        let mut tls = ServerConnection::new(config.clone().unwrap()).unwrap();
                        while tls.is_handshaking() && tls.complete_io(&mut tcp).is_ok() {}
                        let _ = finished.send(!tls.is_handshaking());
                    }
                }
            }
        });
        clients
    }

    async fn asked(kind: Kind, versions: &'static [&'static rustls::SupportedProtocolVersion]) -> Answer {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        serve(listener, kind, versions);
        ask(address, Duration::from_millis(700)).await.0
    }

    /// Windows before 11 has no TLS 1.3.
    static OLD: [&rustls::SupportedProtocolVersion; 1] = [&rustls::version::TLS12];

    #[tokio::test]
    async fn no_server_thinks_that_somebody_could_not_sign_in() {
        // macrdp takes whoever leaves after the handshake for that, and locks the door after the fifth time
        for versions in [&OLD, rustls::ALL_VERSIONS] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let clients = serve(listener, Kind::Desktop("MacBook"), versions);
            ask(address, Duration::from_millis(700)).await;
            assert_eq!(clients.recv_timeout(Duration::from_secs(2)), Ok(false));
        }
    }

    #[tokio::test]
    async fn a_desktop_says_its_name_in_its_certificate() {
        for versions in [&OLD, rustls::ALL_VERSIONS] {
            let answer = asked(Kind::Desktop("DESKTOP-7"), versions).await;
            let Answer::Desktop(Some(certificate)) = answer else {
                panic!("{answer:?}")
            };
            assert_eq!(name_in(&certificate).as_deref(), Some("DESKTOP-7"));
        }
        assert_eq!(name_in(b"no certificate"), None);
    }

    #[tokio::test]
    async fn others_are_told_apart() {
        let all = rustls::ALL_VERSIONS;
        assert_eq!(asked(Kind::WithoutTls, all).await, Answer::Desktop(None));
        assert_eq!(asked(Kind::Silent, all).await, Answer::Silence);
        assert_eq!(asked(Kind::ClosesAtOnce, all).await, Answer::Silence);
        assert_eq!(asked(Kind::WebServer, all).await, Answer::SomethingElse);
        let nobody = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap(); // closed again
        assert_eq!(ask(nobody, Duration::from_millis(700)).await, (Answer::Silence, None));
    }

    #[tokio::test]
    async fn nobody_can_keep_us_waiting() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        serve(listener, Kind::Drips, rustls::ALL_VERSIONS);
        let start = Instant::now();
        assert_eq!(ask(address, Duration::from_millis(300)).await.0, Answer::Silence);
        assert!(start.elapsed() < Duration::from_secs(1), "{:?}", start.elapsed());
    }

    #[test]
    fn a_name_is_worth_showing_or_not() {
        for (name, shown) in [
            ("DESKTOP-7", Some("DESKTOP-7")),
            ("bi-os.lan.", Some("bi-os")),
            ("pc7.corp.example.com", Some("pc7")),
            ("Máy của Lan", Some("Máy của Lan")),
            ("localhost", None),
            ("localhost.localdomain", None),
            ("lamco-rdp-server", None), // the same on every computer
            ("192.168.1.5", None),
            ("PC\n1.2.3.4 connected", None), // it is also written to the log
            ("  ", None),
            ("", None),
        ] {
            assert_eq!(worth_showing(name).as_deref(), shown, "{name}");
        }
    }

    /// Answers one question: `answer` comes after the question, which is sent back as it came.
    fn name_server(flags: [u8; 2], answers: u8, answer: &'static [u8]) -> SocketAddr {
        let socket = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        let address = socket.local_addr().unwrap();
        thread::spawn(move || {
            let mut question = [0; 512];
            let (n, from) = socket.recv_from(&mut question).unwrap();
            assert_eq!(question[2..12], [1, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
            assert_eq!(
                &question[12..n],
                b"\x03163\x0231\x03168\x03192\x07in-addr\x04arpa\0\0\x0c\0\x01"
            );
            socket.send_to(b"noise", from).unwrap();
            let head = [
                question[0],
                question[1],
                flags[0],
                flags[1],
                0,
                1,
                0,
                answers,
                0,
                0,
                0,
                0,
            ];
            socket
                .send_to(&[&head, &question[12..n], answer].concat(), from)
                .unwrap();
        });
        address
    }

    #[tokio::test]
    async fn the_router_knows_the_name_of_an_address() {
        let ip = Ipv4Addr::new(192, 168, 31, 163);
        // the name of the question is pointed at (c0 0c), and so is the end of the answer: "bi-os" + "arpa"
        let pointers = b"\xc0\x0c\0\x0c\0\x01\0\0\0\x3c\0\x08\x05bi-os\xc0\x23";
        let server = name_server([0x81, 0x80], 1, pointers);
        assert_eq!(name_from(server, ip).await.as_deref(), Some("bi-os.arpa"));
        // another kind of record comes first
        let two = b"\xc0\x0c\0\x05\0\x01\0\0\0\x3c\0\x02\xc0\x0c\xc0\x0c\0\x0c\0\x01\0\0\0\x3c\0\x07\x05bi-os\0";
        assert_eq!(
            name_from(name_server([0x81, 0x80], 2, two), ip).await.as_deref(),
            Some("bi-os")
        );
        assert_eq!(
            name_from(name_server([0x81, 0x83], 0, b""), ip).await,
            None,
            "no such name"
        );
        let endless = b"\xc0\x0c\0\x0c\0\x01\0\0\0\x3c\0\x02\xc0\x39";
        assert_eq!(name_from(name_server([0x81, 0x80], 1, endless), ip).await, None);
        assert_eq!(
            name_from(name_server([0x81, 0x80], 1, b"\xc0"), ip).await,
            None,
            "cut off"
        );
    }
}
