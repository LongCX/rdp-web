//! Tailscale on this machine: our address there, and the other computers.

use serde::Deserialize;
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

/// Those that are online, this one too, with their names. None without Tailscale.
pub async fn computers() -> Vec<(Ipv4Addr, String)> {
    computers_at(Path::new(SOCKET)).await
}

async fn computers_at(socket: &Path) -> Vec<(Ipv4Addr, String)> {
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
    let Ok(Ok(answer)) = timeout(PATIENCE, answer).await else {
        return Vec::new();
    };
    answer
        .split_once("\r\n\r\n")
        .map_or_else(Vec::new, |(_, status)| in_status(status))
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Status {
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

fn in_status(status: &str) -> Vec<(Ipv4Addr, String)> {
    let Ok(status) = serde_json::from_str::<Status>(status) else {
        return Vec::new();
    };
    let nodes = status
        .this
        .into_iter()
        .chain(status.peer.into_iter().flatten().map(|(_, node)| node));
    nodes
        // phones are not controlled this way, and Mullvad's servers are no computers of ours
        .filter(|n| n.online && !["iOS", "tvOS", "android"].contains(&n.system.as_str()))
        .filter(|n| !n.dns_name.ends_with(".mullvad.ts.net."))
        .filter_map(|n| {
            let address = n.addresses?.into_iter().find_map(|ip| match ip {
                IpAddr::V4(v4) => Some(v4),
                IpAddr::V6(_) => None,
            })?;
            let name = n.dns_name.split('.').next().filter(|name| !name.is_empty());
            Some((address, name.unwrap_or(&n.host_name).to_owned()))
        })
        .collect()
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
        let mut found = in_status(status);
        found.sort();
        assert_eq!(
            found,
            [
                (Ipv4Addr::new(100, 64, 0, 1), "nas".to_string()),
                (Ipv4Addr::new(100, 64, 0, 2), "desktop-7".to_string()),
                (Ipv4Addr::new(100, 64, 0, 3), "Laptop".to_string()),
            ]
        );
        assert!(in_status("").is_empty());
        assert!(in_status(r#"{"BackendState": "NeedsLogin", "Self": null, "Peer": null}"#).is_empty());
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
            stream.write_all(b"HTTP/1.0 200 OK\r\nX: y\r\n\r\n{\"Self\":{\"HostName\":\"me\",\"TailscaleIPs\":[\"100.64.0.9\"],\"Online\":true}}").await.unwrap();
            String::from_utf8(request[..n].to_vec()).unwrap()
        });
        assert_eq!(computers_at(&path).await, [([100, 64, 0, 9].into(), "me".to_string())]);
        let asked = asked.await.unwrap();
        assert!(asked.starts_with("GET /localapi/v0/status HTTP/1.0\r\n"), "{asked}");
        assert!(asked.contains("Host: local-tailscaled.sock\r\n") && asked.ends_with("\r\n\r\n"));
        std::fs::remove_file(&path).unwrap();
        assert!(computers_at(&path).await.is_empty(), "no Tailscale here");
    }
}
