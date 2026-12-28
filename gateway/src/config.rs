use serde::{Deserialize, Serialize};
use std::{collections::HashSet, net::SocketAddr};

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
    #[serde(rename = "machine", default)]
    pub machines: Vec<Machine>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Machine {
    pub name: String,
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
}

fn default_listen() -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], 8080))
}

fn default_port() -> u16 {
    3389
}

pub fn parse(text: &str) -> Result<Config, String> {
    let config: Config = toml::from_str(text).map_err(|e| e.to_string())?;
    if config.machines.is_empty() {
        return Err("no [[machine]] is configured".into());
    }
    let mut seen = HashSet::new();
    for m in &config.machines {
        if m.host.is_empty() || m.host.contains(['/', ' ']) {
            return Err(format!("machine \"{}\": bad host \"{}\"", m.name, m.host));
        }
        if !seen.insert((&m.host, m.port)) {
            return Err(format!("{}:{} is listed twice", m.host, m.port));
        }
    }
    Ok(config)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn example_is_valid() {
        let c = parse(include_str!("../rdp-web.toml")).unwrap();
        assert_eq!(c.listen, default_listen());
        assert_eq!(c.machines[0].port, 3389);
    }

    #[test]
    fn mistakes_are_reported() {
        for bad in [
            "",
            "[[machine]]\nname='a'",
            "[[machine]]\nname='a'\nhost='x'\nprot=1",
            "[[machine]]\nname='a'\nhost='rdp://x'",
            "[[machine]]\nname='a'\nhost='x'\n[[machine]]\nname='b'\nhost='x'",
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }
}
