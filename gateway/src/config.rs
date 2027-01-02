use crate::network::Network;
use serde::Deserialize;
use std::net::SocketAddr;

/// Everything has a default, so there need not be a file.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    #[serde(default = "default_listen")]
    pub listen: SocketAddr,
    /// Where to accept WebTransport; by default on this machine's Tailscale address. See `udp`.
    pub udp: Option<SocketAddr>,
    /// Extra names the page may be opened under, see `web::known_host`.
    #[serde(default)]
    pub hostnames: Vec<String>,
    /// Where to look for computers, instead of the local networks that this machine is part of.
    pub networks: Option<Vec<Network>>,
    /// Where Remote Desktop listens on them.
    #[serde(default = "default_ports")]
    pub ports: Vec<u16>,
    /// The computers, which had to be listed before they were found by themselves. No longer used.
    #[serde(rename = "machine", default)]
    pub listed: Vec<toml::Value>,
}

fn default_listen() -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], 8080))
}

/// The second one is that of macrdp, which makes a Mac take part.
fn default_ports() -> Vec<u16> {
    vec![3389, 3390]
}

pub fn parse(text: &str) -> Result<Config, String> {
    toml::from_str(text).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_has_to_be_configured() {
        let c = parse("").unwrap();
        assert_eq!((c.listen, c.ports), (default_listen(), vec![3389, 3390]));
        assert!(c.networks.is_none() && c.udp.is_none() && c.hostnames.is_empty());
    }

    #[test]
    fn the_file_of_an_earlier_version_still_works() {
        let c = parse(
            "listen = '127.0.0.1:9000'\n[[machine]]\nname='a'\nhost='x'\n[[machine]]\nname='b'\nhost='y'\nport=1",
        );
        let c = c.unwrap();
        assert_eq!((c.listen.port(), c.listed.len()), (9000, 2));
    }

    #[test]
    fn mistakes_are_reported() {
        assert_eq!(
            parse("networks = ['10.1.0.0/24', '10.2.0.0/22']")
                .unwrap()
                .networks
                .unwrap()
                .len(),
            2
        );
        assert!(parse("networks = []").unwrap().networks.unwrap().is_empty());
        for bad in [
            "prots = [1]",
            "ports = 3390",
            "ports = [70000]",
            "networks = ['10.1.0.0']",
            "networks = ['10.0.0.0/8']",
            "listen = 8080",
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }
}
