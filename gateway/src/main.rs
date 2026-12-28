//! Serves the rdp-web page and bridges its WebSockets to the RDP machines listed in the
//! configuration. RDP's own encryption runs from the browser to the machine; this only moves bytes.

mod bridge;
mod config;
mod congestion;
mod sessions;
mod udp;
mod web;

use axum::serve::ListenerExt;
use std::{path::PathBuf, process::exit};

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
    let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    let config = config::parse(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    let listener = tokio::net::TcpListener::bind(config.listen)
        .await
        .map_err(|e| format!("{}: {e}", config.listen))?;
    println!(
        "listening on http://{}, {} machine(s)",
        config.listen,
        config.machines.len()
    );
    let listener = listener.tap_io(|tcp| {
        let _ = tcp.set_nodelay(true);
    });
    axum::serve(listener, web::app(config)).await.map_err(|e| e.to_string())
}
