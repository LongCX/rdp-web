//! Serves the rdp-web page, finds the RDP machines around, and bridges the page's WebSockets to them.
//! RDP's own encryption runs from the browser to the machine; this only moves bytes.

mod bridge;
mod config;
mod congestion;
mod find;
mod identify;
mod network;
mod sessions;
mod tailnet;
mod udp;
mod web;

use axum::serve::ListenerExt;
use std::{io::ErrorKind, path::PathBuf, process::exit};

#[tokio::main]
async fn main() {
    let argument = std::env::args_os().nth(1);
    if argument.as_deref() == Some("--version".as_ref()) {
        println!("rdp-web {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    let path = argument.map_or_else(|| PathBuf::from("/etc/rdp-web.toml"), PathBuf::from);
    if let Err(e) = run(path).await {
        eprintln!("rdp-web: {e}");
        exit(1);
    }
}

async fn run(path: PathBuf) -> Result<(), String> {
    let text = match std::fs::read_to_string(&path) {
        Err(e) if e.kind() == ErrorKind::NotFound => String::new(),
        text => text.map_err(|e| format!("{}: {e}", path.display()))?,
    };
    let config = config::parse(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    let listener = tokio::net::TcpListener::bind(config.listen)
        .await
        .map_err(|e| format!("{}: {e}", config.listen))?;
    println!("listening on http://{}", config.listen);
    let networks = config.networks.clone().unwrap_or_else(network::local);
    let places: Vec<_> = networks
        .iter()
        .map(|n| n.to_string())
        .chain(["Tailscale".into()])
        .collect();
    let ports: Vec<_> = config.ports.iter().map(|port| port.to_string()).collect();
    println!(
        "looks for computers in: {}; at port {}",
        places.join(", "),
        ports.join(" or ")
    );
    if !config.listed.is_empty() {
        println!("{}: [[machine]] is no longer used and can be deleted", path.display());
    }
    let listener = listener.tap_io(|tcp| {
        let _ = tcp.set_nodelay(true);
    });
    axum::serve(listener, web::app(config)).await.map_err(|e| e.to_string())
}
