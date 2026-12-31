//! Looks for computers with Remote Desktop, in the local networks and on the tailnet, while somebody has the page open.

use crate::{
    identify::{self, Answer},
    network::{self, Network},
    tailnet,
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{net::TcpStream, sync::Semaphore, task::JoinSet, time::timeout};

/// How many addresses are tried at a time: a whole home network.
const AT_ONCE: usize = 256;
/// For those that are known. In the crowd that follows, it would take longer to notice their answers.
const HEAD_START: Duration = Duration::from_millis(100);
/// A computer in the same network answers well within this.
const PATIENCE: Duration = Duration::from_secs(1);
/// The way over Tailscale may have to be found first.
const PATIENCE_FAR: Duration = Duration::from_secs(3);
/// How long an answer counts. The page asks every ten seconds.
const FRESH: Duration = Duration::from_secs(20);
/// The same for a whole search.
const COMPLETE: Duration = Duration::from_secs(90);
/// How soon a computer whose name is not known is asked again. Some servers take whoever asks for somebody who wants to
/// get in, and check whether the one who is in is still there.
const ASK_AGAIN: Duration = Duration::from_secs(300);
/// One that has not answered for so long is no longer listed.
const FORGET: Duration = Duration::from_secs(24 * 3600);

#[derive(Debug, Clone, Serialize)]
pub struct Machine {
    pub name: String,
    pub host: String,
    pub port: u16,
}

#[derive(Serialize)]
pub struct Overview {
    pub machines: Vec<Listed>,
    /// More may come soon.
    pub searching: bool,
}

#[derive(Serialize)]
pub struct Listed {
    #[serde(flatten)]
    pub machine: Machine,
    /// Its other addresses, under which it isn't listed.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub also: Vec<String>,
    /// How many ms it takes to connect to it, or null if it doesn't answer. Missing while that is being found out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ms: Option<Option<u32>>,
}

pub struct Finder {
    /// Instead of those that this machine is part of.
    networks: Option<Vec<Network>>,
    port: u16,
    search_every: Duration,
    check_every: Duration,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    found: BTreeMap<Ipv4Addr, Found>,
    /// When all addresses were tried last, and when those that are known were.
    searched: Option<Instant>,
    checked: Option<Instant>,
    busy: bool,
}

struct Found {
    name: Option<String>,
    certificate: Option<Vec<u8>>,
    ms: Option<u32>,
    checked: Instant,
    /// When it was last there, and when it was last asked who it is.
    answered: Instant,
    asked: Instant,
}

impl Finder {
    pub fn new(networks: Option<Vec<Network>>, port: u16) -> Self {
        Self {
            networks,
            port,
            search_every: Duration::from_secs(30),
            check_every: Duration::from_secs(8),
            state: Mutex::default(),
        }
    }

    /// What is known now. Finds out more in the background, for the next time.
    pub fn overview(self: &Arc<Self>) -> Overview {
        let now = Instant::now();
        let mut state = self.state.lock().unwrap();
        let due = |last: Option<Instant>, every| last.is_none_or(|at| now - at >= every);
        let everywhere = due(state.searched, self.search_every);
        if !state.busy && (everywhere || due(state.checked, self.check_every)) {
            state.busy = true;
            tokio::spawn(self.clone().look(everywhere));
        }
        Overview {
            machines: listed(&state.found, self.port, now),
            searching: due(state.searched, COMPLETE),
        }
    }

    /// The machine that the page may connect to under this address: only Remote Desktop, and only where it is searched
    /// for. It need not have been found, so that a page finds its way back when the gateway has just started.
    pub fn machine(&self, host: &str, port: u16) -> Option<Machine> {
        let address: Ipv4Addr = host.parse().ok()?;
        let on_tailnet = || tailnet::contains(address.into()) && tailnet::own_address().is_some();
        if port != self.port || !(self.networks().iter().any(|n| n.contains(address)) || on_tailnet()) {
            return None;
        }
        let state = self.state.lock().unwrap();
        let name = state.found.get(&address).and_then(|f| f.name.clone());
        Some(Machine {
            name: name.unwrap_or_else(|| host.to_owned()),
            host: host.to_owned(),
            port,
        })
    }

    fn networks(&self) -> Vec<Network> {
        self.networks.clone().unwrap_or_else(network::local)
    }

    /// Tries the addresses that are known, or all of them.
    async fn look(self: Arc<Self>, everywhere: bool) {
        let mut names = HashMap::new();
        if everywhere {
            names.extend(tailnet::computers().await);
        }
        let slots = Arc::new(Semaphore::new(AT_ONCE));
        let mut visits = JoinSet::new();
        let mut visit = |address, name| {
            let (finder, slots) = (self.clone(), slots.clone());
            visits.spawn(async move {
                let _slot = slots.acquire().await;
                finder.visit(address, name).await;
            });
        };
        let known: BTreeSet<_> = self.state.lock().unwrap().found.keys().copied().collect();
        for address in &known {
            visit(*address, names.get(address).cloned());
        }
        if everywhere {
            if !known.is_empty() {
                tokio::time::sleep(HEAD_START).await;
            }
            let mut others: BTreeSet<_> = self.networks().into_iter().flat_map(Network::addresses).collect();
            others.extend(names.keys());
            for address in others.difference(&known) {
                visit(*address, names.remove(address));
            }
        }
        while visits.join_next().await.is_some() {}
        let now = Some(Instant::now());
        let mut state = self.state.lock().unwrap();
        (state.busy, state.checked) = (false, now);
        if everywhere {
            state.searched = now;
        }
    }

    /// `name`: the one that it has on the tailnet.
    async fn visit(&self, address: Ipv4Addr, name: Option<String>) {
        let server = SocketAddr::from((address, self.port));
        let far = tailnet::contains(address.into());
        let patience = if far { PATIENCE_FAR } else { PATIENCE };
        let start = Instant::now();
        let ms = matches!(timeout(patience, TcpStream::connect(server)).await, Ok(Ok(_)))
            .then(|| start.elapsed().as_millis() as u32);
        if !self.note(address, ms, name.as_deref()) {
            return;
        }
        let ((answer, took), heard) = tokio::join!(identify::ask(server, PATIENCE_FAR), async {
            if far { None } else { name_on_the_network(address).await }
        });
        let certificate = match answer {
            Answer::Desktop(certificate) => certificate,
            Answer::Silence => None,
            Answer::SomethingElse => {
                self.state.lock().unwrap().found.remove(&address);
                return;
            }
        };
        let written = certificate.as_deref().and_then(identify::name_in);
        let name = name
            .or(heard)
            .or_else(|| written.and_then(|name| identify::worth_showing(&name)));
        let now = Instant::now();
        let mut state = self.state.lock().unwrap();
        if let Some(found) = state.found.get_mut(&address) {
            found.asked = now;
            let same = certificate.is_none() || certificate == found.certificate;
            found.name = name.or(found.name.take().filter(|_| same));
            found.certificate = certificate.or(found.certificate.take());
            return;
        }
        println!("found {} at {address}", name.as_deref().unwrap_or("a computer"));
        let found = Found {
            name,
            certificate,
            ms: took.or(ms),
            checked: now,
            answered: now,
            asked: now,
        };
        state.found.insert(address, found);
    }

    /// Whether the computer is there. Returns whether it has to be asked who it is.
    fn note(&self, address: Ipv4Addr, ms: Option<u32>, name: Option<&str>) -> bool {
        let now = Instant::now();
        let mut state = self.state.lock().unwrap();
        let Some(found) = state.found.get_mut(&address) else {
            return ms.is_some();
        };
        let was_away = found.ms.is_none();
        (found.ms, found.checked) = (ms, now);
        if let Some(name) = name {
            found.name = Some(name.to_owned());
        }
        if ms.is_none() {
            if now - found.answered > FORGET {
                state.found.remove(&address);
            }
            return false;
        }
        found.answered = now;
        // meanwhile the address may have gone to another computer
        (was_away || found.name.is_none()) && now - found.asked > ASK_AGAIN
    }
}

/// By name, and those without one after them. A computer that can be reached in two ways is there once.
fn listed(found: &BTreeMap<Ipv4Addr, Found>, port: u16, now: Instant) -> Vec<Listed> {
    // the lower the better; the way over the local network is shorter
    let rank = |address: Ipv4Addr, found: &Found| (found.ms.is_none(), tailnet::contains(address.into()));
    let same = |one: &Found, other: &Found| one.certificate.is_some() && one.certificate == other.certificate;
    let has_better_way = |address: Ipv4Addr, this: &Found| {
        let mut ways = found.iter().filter(|(_, that)| same(this, that));
        ways.any(|(other, that)| rank(*other, that) < rank(address, this))
    };
    let other_ways = |this: &Found| {
        let ways = found
            .iter()
            .filter(|(other, that)| same(this, that) && has_better_way(**other, that));
        ways.map(|(other, _)| other.to_string()).collect()
    };
    let mut list: Vec<_> = found
        .iter()
        .filter(|(address, this)| !has_better_way(**address, this))
        .collect();
    list.sort_by_key(|(address, this)| {
        (
            this.name.is_none(),
            this.name.as_ref().map(|n| n.to_lowercase()),
            **address,
        )
    });
    list.into_iter()
        .map(|(address, this)| Listed {
            machine: Machine {
                name: this.name.clone().unwrap_or_else(|| address.to_string()),
                host: address.to_string(),
                port,
            },
            also: other_ways(this),
            ms: (now - this.checked <= FRESH).then_some(this.ms),
        })
        .collect()
}

/// What the router calls it, or the computer itself.
async fn name_on_the_network(address: Ipv4Addr) -> Option<String> {
    let servers = network::name_servers().into_iter().map(|server| (server, 53));
    let mut questions: Vec<_> = servers
        .chain([(address, 5353)])
        .map(|server| tokio::spawn(identify::name_from(server.into(), address)))
        .collect();
    for question in questions.drain(..) {
        let name = question.await.ok().flatten();
        if let Some(name) = name.and_then(|name| identify::worth_showing(&name)) {
            return Some(name);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::identify::tests::{Kind, serve};
    use std::net::TcpListener;

    /// Servers at 127.0.`third`.1, .2 and so on, all with the same port, and somebody who looks for them.
    async fn finder(third: u8, kinds: &[Kind]) -> Arc<Finder> {
        let first = TcpListener::bind((Ipv4Addr::new(127, 0, third, 1), 0)).unwrap();
        let port = first.local_addr().unwrap().port();
        let others =
            (2..=kinds.len() as u8).map(|i| TcpListener::bind((Ipv4Addr::new(127, 0, third, i), port)).unwrap());
        for (listener, kind) in std::iter::once(first).chain(others).zip(kinds) {
            serve(listener, *kind, rustls::ALL_VERSIONS);
        }
        let network = Network::try_from(format!("127.0.{third}.0/29")).unwrap();
        let mut finder = Finder::new(Some(vec![network]), port);
        (finder.search_every, finder.check_every) = (Duration::ZERO, Duration::ZERO);
        Arc::new(finder)
    }

    /// Asks as the page does, until the first search is over.
    async fn settled(finder: &Arc<Finder>) -> Overview {
        for _ in 0..200 {
            let overview = finder.overview();
            if !overview.searching {
                return overview;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("still searching")
    }

    #[tokio::test]
    async fn computers_with_remote_desktop_are_found_by_themselves() {
        let kinds = [
            Kind::Desktop("DESKTOP-7"),
            Kind::WebServer,
            Kind::Silent,
            Kind::WithoutTls,
            Kind::Desktop("bi-os.lan"),
        ];
        let finder = finder(21, &kinds).await;
        let first = finder.overview();
        assert!(
            first.searching && first.machines.is_empty(),
            "the page is not kept waiting"
        );
        let found = settled(&finder).await.machines;
        let names: Vec<_> = found
            .iter()
            .map(|m| (m.machine.name.as_str(), m.machine.host.as_str()))
            .collect();
        // the web server is not among them, and those that do not say their name go by their address
        let expected = [
            ("bi-os", "127.0.21.5"),
            ("DESKTOP-7", "127.0.21.1"),
            ("127.0.21.3", "127.0.21.3"),
            ("127.0.21.4", "127.0.21.4"),
        ];
        assert_eq!(names, expected);
        assert!(
            found
                .iter()
                .all(|m| matches!(m.ms, Some(Some(0..500))) && m.machine.port == finder.port)
        );
    }

    #[tokio::test]
    async fn one_that_goes_away_stays_in_the_list_without_an_answer() {
        let finder = finder(22, &[Kind::Desktop("DESKTOP-7")]).await;
        assert_eq!(settled(&finder).await.machines.len(), 1);
        // as if the computer had been at another port
        let gone = Arc::new(Finder {
            port: 1,
            search_every: Duration::ZERO,
            check_every: Duration::ZERO,
            networks: Some(Vec::new()),
            state: Mutex::new(State {
                found: std::mem::take(&mut finder.state.lock().unwrap().found),
                ..State::default()
            }),
        });
        for _ in 0..100 {
            let overview = gone.overview();
            if overview.machines[0].ms == Some(None) {
                return assert_eq!(overview.machines[0].machine.name, "DESKTOP-7");
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("it still seems to be there")
    }

    #[tokio::test]
    async fn an_address_that_goes_to_another_computer_loses_its_name() {
        let finder = finder(23, &[Kind::Desktop("lamco-rdp-server")]).await;
        let (address, long_ago) = (Ipv4Addr::new(127, 0, 23, 1), Instant::now() - 2 * ASK_AGAIN);
        let before = Found {
            name: Some("DESKTOP-7".into()),
            certificate: Some(b"another".to_vec()),
            ms: None,
            checked: long_ago,
            answered: long_ago,
            asked: long_ago,
        };
        finder.state.lock().unwrap().found.insert(address, before);
        let found = settled(&finder).await.machines;
        assert_eq!(found[0].machine.name, "127.0.23.1");
    }

    #[test]
    fn only_remote_desktop_in_the_places_searched_may_be_connected_to() {
        let finder = Finder::new(Some(vec!["192.168.1.0/24".to_string().try_into().unwrap()]), 3389);
        // also one that has not been found, so that a page finds its way back after the gateway was started again
        let machine = finder.machine("192.168.1.20", 3389).unwrap();
        assert_eq!(
            (machine.name.as_str(), machine.host.as_str(), machine.port),
            ("192.168.1.20", "192.168.1.20", 3389)
        );
        for (host, port) in [
            ("192.168.1.20", 22),
            ("192.168.2.20", 3389),
            ("127.0.0.1", 3389),
            ("8.8.8.8", 3389),
            ("localhost", 3389),
            ("::1", 3389),
            ("", 3389),
        ] {
            assert!(finder.machine(host, port).is_none(), "{host}:{port}");
        }
    }

    #[test]
    fn a_computer_with_two_addresses_is_listed_once() {
        let now = Instant::now();
        let at = |ip: [u8; 4], certificate: &[u8], ms| {
            let found = Found {
                name: Some("PC".into()),
                certificate: (!certificate.is_empty()).then(|| certificate.to_vec()),
                ms,
                checked: now,
                answered: now,
                asked: now,
            };
            (Ipv4Addr::from(ip), found)
        };
        let shown = |found: Vec<(Ipv4Addr, Found)>| {
            let listed = listed(&found.into_iter().collect(), 3389, now);
            listed.into_iter().map(|m| m.machine.host).collect::<Vec<_>>()
        };
        let (home, tailnet) = ([192, 168, 1, 5], [100, 64, 0, 5]);
        // the page may know it under the other one
        let both = BTreeMap::from([at(tailnet, b"a", Some(3)), at(home, b"a", Some(1))]);
        assert_eq!(listed(&both, 3389, now)[0].also, ["100.64.0.5"]);
        assert_eq!(
            shown(vec![at(tailnet, b"a", Some(3)), at(home, b"a", Some(1))]),
            ["192.168.1.5"],
            "the shorter way"
        );
        assert_eq!(
            shown(vec![at(tailnet, b"a", Some(3)), at(home, b"a", None)]),
            ["100.64.0.5"],
            "the one that works"
        );
        // it has got another address from the router
        assert_eq!(
            shown(vec![at(home, b"a", None), at([192, 168, 1, 9], b"a", Some(1))]),
            ["192.168.1.9"]
        );
        // copies of a virtual machine have the same certificate
        assert_eq!(
            shown(vec![at(home, b"a", Some(1)), at([192, 168, 1, 9], b"a", Some(1))]).len(),
            2
        );
        assert_eq!(
            shown(vec![at(tailnet, b"a", Some(1)), at(home, b"b", Some(1))]).len(),
            2
        );
        assert_eq!(shown(vec![at(tailnet, b"", Some(1)), at(home, b"", Some(1))]).len(), 2);
        assert_eq!(
            shown(vec![at(home, b"a", None), at(tailnet, b"a", None)]),
            ["192.168.1.5"],
            "asleep"
        );
    }

    #[test]
    fn what_was_found_long_ago_is_not_yet_known_again() {
        let now = Instant::now();
        let found = Found {
            name: None,
            certificate: None,
            ms: Some(4),
            checked: now,
            answered: now,
            asked: now,
        };
        let found = BTreeMap::from([(Ipv4Addr::new(192, 168, 1, 5), found)]);
        let text = |now| serde_json::to_string(&listed(&found, 3389, now)).unwrap();
        assert_eq!(
            text(now),
            r#"[{"name":"192.168.1.5","host":"192.168.1.5","port":3389,"ms":4}]"#
        );
        assert_eq!(
            text(now + Duration::from_secs(60)),
            r#"[{"name":"192.168.1.5","host":"192.168.1.5","port":3389}]"#
        );
    }
}
