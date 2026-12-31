//! The local networks that this machine is part of.

use serde::Deserialize;
use std::{
    collections::HashSet,
    fmt, fs,
    net::{IpAddr, Ipv4Addr, UdpSocket},
};

/// IPv4 addresses that begin with the same bits, such as 192.168.1.0/24.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(try_from = "String")]
pub struct Network {
    first: u32,
    bits: u8,
}

/// In a network with more than 4096 addresses one search would take minutes.
const LARGEST: u8 = 20;
/// Of a larger one than this, only the 256 addresses around our own are searched.
const LARGEST_UNASKED: u8 = 22;

impl Network {
    fn around(address: Ipv4Addr, bits: u8) -> Self {
        let first = u32::from(address) & mask(bits);
        Self { first, bits }
    }

    pub fn contains(self, address: Ipv4Addr) -> bool {
        u32::from(address) & mask(self.bits) == self.first
    }

    /// Those that computers can have: The first and the last stand for the network itself and for everybody in it.
    pub fn addresses(self) -> impl Iterator<Item = Ipv4Addr> {
        let last = self.first | !mask(self.bits);
        let edge = u32::from(self.bits < 31);
        (self.first + edge..=last - edge).map(Ipv4Addr::from)
    }
}

fn mask(bits: u8) -> u32 {
    u32::MAX.checked_shl(32 - u32::from(bits)).unwrap_or(0)
}

impl TryFrom<String> for Network {
    type Error = String;

    fn try_from(text: String) -> Result<Self, String> {
        let parts = text.split_once('/');
        let network = parts.and_then(|(address, bits)| Some((address.parse().ok()?, bits.parse().ok()?)));
        match network {
            Some((address, bits @ LARGEST..=32)) => Ok(Self::around(address, bits)),
            Some((_, 0..LARGEST)) => Err(format!("\"{text}\" is too large to search, /{LARGEST} is the most")),
            _ => Err(format!("\"{text}\" is no network like 192.168.1.0/24")),
        }
    }
}

impl fmt::Display for Network {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{}/{}", Ipv4Addr::from(self.first), self.bits)
    }
}

/// Asked anew each time, because a laptop changes them.
pub fn local() -> Vec<Network> {
    in_table(&routes(), own_address)
}

/// Routers, which know the names of the computers around them, and whoever else this machine asks for names.
pub fn name_servers() -> Vec<Ipv4Addr> {
    let configured = fs::read_to_string("/etc/resolv.conf").unwrap_or_default();
    let configured = configured
        .lines()
        .filter_map(|l| l.strip_prefix("nameserver")?.trim().parse::<Ipv4Addr>().ok());
    let mut servers = routers_in(&routes());
    servers.extend(configured);
    let mut seen = HashSet::new();
    servers.retain(|server| seen.insert(*server));
    servers
}

fn routes() -> String {
    fs::read_to_string("/proc/net/route").unwrap_or_default()
}

fn routers_in(table: &str) -> Vec<Ipv4Addr> {
    let router = |line: &str| u32::from_str_radix(line.split_whitespace().nth(2)?, 16).ok();
    let routers = table.lines().skip(1).filter_map(router).filter(|router| *router != 0);
    routers.map(|router| Ipv4Addr::from(router.to_ne_bytes())).collect()
}

/// Private networks that this machine is connected to directly. On a public one the neighbours are strangers.
fn in_table(table: &str, own_address: impl Fn(Network) -> Option<Ipv4Addr>) -> Vec<Network> {
    let mut found = Vec::new();
    for line in table.lines().skip(1) {
        let columns: Vec<_> = line.split_whitespace().collect();
        let number = |i: usize| columns.get(i).and_then(|n| u32::from_str_radix(n, 16).ok());
        let (Some(first), Some(0), Some(mask @ 1..)) = (number(1), number(2), number(7)) else {
            continue; // by way of a router, or no network at all
        };
        // as the kernel has them in memory
        let first = Ipv4Addr::from(first.to_ne_bytes());
        if !first.is_private() || is_for_containers(columns[0]) {
            continue;
        }
        let mut network = Network::around(first, mask.count_ones() as u8);
        if network.bits < LARGEST_UNASKED {
            let Some(own) = own_address(network) else { continue };
            network = Network::around(own, 24);
        }
        if !found.contains(&network) {
            found.push(network);
        }
    }
    found
}

/// The names that Docker and Kubernetes give their networks. `br-lan` is a home network on many routers.
fn is_for_containers(interface: &str) -> bool {
    let docker = |name: &str| name.len() == 12 && name.bytes().all(|b| b.is_ascii_hexdigit());
    ["docker", "veth", "cni", "flannel"]
        .iter()
        .any(|n| interface.starts_with(n))
        || interface.strip_prefix("br-").is_some_and(docker)
}

/// The address that packets into this network would leave from; nothing is sent.
fn own_address(network: Network) -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect((network.addresses().next()?, 9)).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(own) => Some(own),
        IpAddr::V6(_) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn network(text: &str) -> Network {
        text.to_string().try_into().unwrap()
    }

    #[test]
    fn a_network_knows_its_addresses() {
        let home = network("192.168.1.0/24");
        assert!(home.contains([192, 168, 1, 163].into()));
        assert!(!home.contains([192, 168, 2, 1].into()));
        let all: Vec<_> = home.addresses().collect();
        assert_eq!(
            (all.len(), all[0], all[253]),
            (254, [192, 168, 1, 1].into(), [192, 168, 1, 254].into())
        );
        assert_eq!(
            network("10.0.0.7/32").addresses().collect::<Vec<_>>(),
            [Ipv4Addr::new(10, 0, 0, 7)]
        );
        assert_eq!(network("10.0.0.6/31").addresses().count(), 2);
        assert_eq!(network("192.168.1.77/24"), home, "any address of it will do");
        for bad in [
            "",
            "192.168.1.0",
            "192.168.1.0/33",
            "192.168.1/24",
            "fe80::/64",
            "10.0.0.0/8",
        ] {
            assert!(Network::try_from(bad.to_string()).is_err(), "{bad}");
        }
    }

    #[test]
    fn local_networks_come_from_the_table_of_routes() {
        // As the kernel writes it on a computer with little-endian numbers
        let table = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT
eth0\t00000000\t011FA8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0
eth0\t001FA8C0\t00000000\t0001\t0\t0\t100\t00FFFFFF\t0\t0\t0
wlan0\t001FA8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0
eth0\t0032A8C0\t011FA8C0\t0003\t0\t0\t100\t00FFFFFF\t0\t0\t0
docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0
br-0123456789ab\t000012AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0
br-lan\t0000000A\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0
ens3\t007100CB\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0
";
        let table = if cfg!(target_endian = "little") { table } else { return };
        let found = in_table(table, |network| {
            assert_eq!(network.to_string(), "10.0.0.0/16", "only of a large one");
            Some([10, 0, 7, 3].into())
        });
        assert_eq!(found, [network("192.168.31.0/24"), network("10.0.7.0/24")]);
        assert_eq!(
            routers_in(table),
            [[192, 168, 31, 1].into(), Ipv4Addr::new(192, 168, 31, 1)]
        );
    }
}
