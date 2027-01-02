//! Tailscale on this machine: our address there, and the other computers.

use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, UdpSocket},
    path::Path,
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::UnixStream,
    time::timeout,
};

/// Where Tailscale answers programs on the same machine; reading is open to all of them.
const SOCKET: &str = "/var/run/tailscale/tailscaled.sock";
const PATIENCE: Duration = Duration::from_secs(2);

/// The address that packets to Tailscale's own DNS server would leave from; nothing is sent.
pub fn own_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("100.100.100.100:53").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    contains(ip).then_some(ip)
}

/// 100.64.0.0/10
pub fn contains(ip: IpAddr) -> bool {
    matches!(ip, IpAddr::V4(v4) if v4.octets()[0] == 100 && v4.octets()[1] & 0xc0 == 64)
}

/// The computers on it. Phones are not controlled this way, and Mullvad's servers are no computers of ours.
#[derive(Debug, PartialEq)]
pub struct Tailnet {
    pub this: Option<Computer>,
    pub others: Vec<Computer>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Computer {
    pub name: String,
    #[serde(rename = "host")]
    pub address: Ipv4Addr,
    pub online: bool,
}

/// None without Tailscale, or while it is switched off.
pub async fn look() -> Option<Tailnet> {
    ask(Path::new(SOCKET)).await
}

async fn ask(socket: &Path) -> Option<Tailnet> {
    let answer = async {
        let mut stream = UnixStream::connect(socket).await?;
        // 1.0, so that the answer comes in one piece and ends with the connection
        stream
            .write_all(b"GET /localapi/v0/status HTTP/1.0\r\nHost: local-tailscaled.sock\r\n\r\n")
            .await?;
        let mut answer = String::new();
        stream.read_to_string(&mut answer).await?;
        Ok::<_, std::io::Error>(answer)
    };
    let answer = timeout(PATIENCE, answer).await.ok()?.ok()?;
    in_status(answer.split_once("\r\n\r\n")?.1)
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Status {
    backend_state: String,
    #[serde(rename = "Self")]
    this: Option<Node>,
    peer: Option<HashMap<String, Node>>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "PascalCase", default)]
struct Node {
    host_name: String,
    #[serde(rename = "DNSName")]
    dns_name: String,
    #[serde(rename = "OS")]
    system: String,
    #[serde(rename = "TailscaleIPs")]
    addresses: Option<Vec<IpAddr>>,
    online: bool,
}

fn in_status(status: &str) -> Option<Tailnet> {
    let status: Status = serde_json::from_str(status).ok()?;
    if status.backend_state != "Running" {
        return None;
    }
    let peers = status.peer.into_iter().flatten().map(|(_, node)| node);
    let mut others: Vec<_> = peers.filter_map(computer).collect();
    others.sort_by_key(|c| (c.name.to_lowercase(), c.address));
    let this = status.this.and_then(computer);
    Some(Tailnet {
        this: this.map(|c| Computer { online: true, ..c }),
        others,
    })
}

fn computer(node: Node) -> Option<Computer> {
    if ["iOS", "tvOS", "android"].contains(&node.system.as_str()) || node.dns_name.ends_with(".mullvad.ts.net.") {
        return None;
    }
    let address = node.addresses?.into_iter().find_map(|ip| match ip {
        IpAddr::V4(v4) => Some(v4),
        IpAddr::V6(_) => None,
    })?;
    let name = node.dns_name.split('.').next().filter(|name| !name.is_empty());
    Some(Computer {
        name: name.unwrap_or(&node.host_name).to_owned(),
        address,
        online: node.online,
    })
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
            assert_eq!(contains(ip.parse().unwrap()), expected, "{ip}");
        }
    }

    #[test]
    fn computers_on_the_tailnet_come_with_their_names() {
        // what Tailscale tells, with much left out
        let status = r#"{
            "BackendState": "Running",
            "Self": {"HostName": "nas", "DNSName": "nas.tail1234.ts.net.", "OS": "linux",
                     "TailscaleIPs": ["100.64.0.1", "fd7a:115c:a1e0::1"], "Online": true},
            "Peer": {
                "nodekey:1": {"HostName": "DESKTOP-7", "DNSName": "desktop-7.tail1234.ts.net.", "OS": "windows",
                              "TailscaleIPs": ["fd7a:115c:a1e0::2", "100.64.0.2"], "Online": true},
                "nodekey:2": {"HostName": "Laptop", "DNSName": "", "OS": "linux",
                              "TailscaleIPs": ["100.64.0.3"], "Online": true},
                "nodekey:3": {"HostName": "asleep", "DNSName": "asleep.tail1234.ts.net.", "OS": "windows",
                              "TailscaleIPs": ["100.64.0.4"], "Online": false},
                "nodekey:4": {"HostName": "localhost", "DNSName": "iphone.tail1234.ts.net.", "OS": "iOS",
                              "TailscaleIPs": ["100.64.0.5"], "Online": true},
                "nodekey:5": {"HostName": "new", "TailscaleIPs": null, "Online": true}
            }
        }"#;
        let computer = |last, name: &str, online| Computer {
            name: name.into(),
            address: Ipv4Addr::new(100, 64, 0, last),
            online,
        };
        let found = in_status(status).unwrap();
        assert_eq!(found.this, Some(computer(1, "nas", true)));
        // phones and those without an address are left out
        let others = [
            computer(4, "asleep", false),
            computer(2, "desktop-7", true),
            computer(3, "Laptop", true),
        ];
        assert_eq!(found.others, others);
    }

    #[test]
    fn a_tailnet_that_is_not_there_is_not_an_empty_one() {
        let alone = r#"{"BackendState": "Running", "Self": {"HostName": "nas", "TailscaleIPs": ["100.64.0.1"]}}"#;
        assert!(in_status(alone).unwrap().others.is_empty());
        for none in [
            "",
            r#"{"BackendState": "NeedsLogin", "Self": {"HostName": "nas", "TailscaleIPs": null}, "Peer": null}"#,
            r#"{"BackendState": "Stopped", "Self": {"HostName": "nas", "TailscaleIPs": ["100.64.0.1"]}}"#,
        ] {
            assert!(in_status(none).is_none(), "{none}");
        }
    }

    #[tokio::test]
    async fn tailscale_is_asked_through_its_socket() {
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::UnixListener,
        };
        let path = std::env::temp_dir().join(format!("rdp-web-test-{}.sock", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let listener = UnixListener::bind(&path).unwrap();
        let asked = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 1000];
            let n = stream.read(&mut request).await.unwrap();
            stream.write_all(b"HTTP/1.0 200 OK\r\nX: y\r\n\r\n{\"BackendState\":\"Running\",\"Self\":{\"HostName\":\"me\",\"TailscaleIPs\":[\"100.64.0.9\"],\"Online\":true}}").await.unwrap();
            String::from_utf8(request[..n].to_vec()).unwrap()
        });
        let this = ask(&path).await.unwrap().this.unwrap();
        assert_eq!((this.name.as_str(), this.address), ("me", [100, 64, 0, 9].into()));
        let asked = asked.await.unwrap();
        assert!(asked.starts_with("GET /localapi/v0/status HTTP/1.0\r\n"), "{asked}");
        assert!(asked.contains("Host: local-tailscaled.sock\r\n") && asked.ends_with("\r\n\r\n"));
        std::fs::remove_file(&path).unwrap();
        assert!(ask(&path).await.is_none(), "no Tailscale here");
    }
}
