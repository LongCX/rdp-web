//! The page, the machine list, and the checks on who may open a connection.

use crate::{
    bridge,
    config::{Config, Machine},
    sessions::{Session, Sessions},
    udp::{Ticket, Udp},
};
use axum::{
    Json, Router,
    extract::{Path, Query, Request, State, WebSocketUpgrade},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use rust_embed::RustEmbed;
use serde::Deserialize;
use std::{
    net::IpAddr,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{net::TcpStream, sync::Mutex, time::timeout};
use tower_http::compression::CompressionLayer;

#[derive(RustEmbed)]
#[folder = "../dist"]
struct Page;

struct App {
    config: Config,
    udp: Arc<Udp>,
    sessions: Sessions,
    status: Mutex<Option<(Instant, Vec<Option<u32>>)>>,
}

#[derive(Deserialize)]
struct Caller {
    browser: Option<String>,
}

pub fn app(config: Config) -> Router {
    let app = Arc::new(App {
        udp: Udp::new(config.udp),
        sessions: Sessions::default(),
        status: Mutex::default(),
        config,
    });
    Router::new()
        .route("/api/machines", get(machines))
        .route("/api/status", get(status))
        .route("/api/ping", get(|| async { StatusCode::NO_CONTENT }))
        .fallback(get(file))
        .layer(CompressionLayer::new())
        .route("/rdp/{host}/{port}", get(connect))
        .route("/api/udp/{host}/{port}", post(ticket))
        .layer(middleware::from_fn_with_state(app.clone(), guard))
        .with_state(app)
}

async fn machines(State(app): State<Arc<App>>) -> Json<Vec<Machine>> {
    Json(app.config.machines.clone())
}

/// For each machine, how many ms it takes to connect to it; null if it doesn't answer.
async fn status(State(app): State<Arc<App>>) -> Json<Vec<Option<u32>>> {
    // one check serves all who ask at the time
    let mut last = app.status.lock().await;
    if let Some((_, status)) = last.as_ref().filter(|(at, _)| at.elapsed() < Duration::from_secs(8)) {
        return Json(status.clone());
    }
    let checks: Vec<_> = app
        .config
        .machines
        .iter()
        .cloned()
        .map(|m| {
            tokio::spawn(async move {
                let start = Instant::now();
                let tcp = timeout(Duration::from_secs(2), TcpStream::connect((m.host.as_str(), m.port))).await;
                matches!(tcp, Ok(Ok(_))).then(|| start.elapsed().as_millis() as u32)
            })
        })
        .collect();
    let mut status = Vec::new();
    for check in checks {
        status.push(check.await.ok().flatten());
    }
    *last = Some((Instant::now(), status.clone()));
    Json(status)
}

async fn connect(
    State(app): State<Arc<App>>,
    Path((host, port)): Path<(String, u16)>,
    Query(caller): Query<Caller>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    match allowed(&app, &host, port, caller, &headers) {
        Ok(session) => upgrade
            .protocols(["binary"])
            .on_upgrade(move |ws| bridge::run(ws, session)),
        Err(refusal) => refusal.into_response(),
    }
}

/// Permission to connect once over UDP instead.
async fn ticket(
    State(app): State<Arc<App>>,
    Path((host, port)): Path<(String, u16)>,
    Query(caller): Query<Caller>,
    headers: HeaderMap,
) -> Result<Json<Ticket>, (StatusCode, &'static str)> {
    let session = allowed(&app, &host, port, caller, &headers)?;
    app.udp
        .ticket(session)
        .map(Json)
        .ok_or((StatusCode::SERVICE_UNAVAILABLE, "no udp"))
}

fn allowed(
    app: &App,
    host: &str,
    port: u16,
    caller: Caller,
    headers: &HeaderMap,
) -> Result<Session, (StatusCode, &'static str)> {
    // other web sites can make the browser open WebSockets here too, so only our own page may
    if !same_origin(headers) {
        return Err((StatusCode::FORBIDDEN, "wrong origin"));
    }
    let machine = app
        .config
        .machines
        .iter()
        .find(|m| m.host == host && m.port == port)
        .cloned()
        .ok_or((StatusCode::NOT_FOUND, "unknown machine"))?;
    // set by `tailscale serve`; only used for the log
    let who = headers
        .get("tailscale-user-login")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("local");
    Ok(app.sessions.start(machine, who.to_owned(), caller.browser))
}

async fn file(uri: Uri, headers: HeaderMap) -> Response {
    let path = match uri.path() {
        "/" => "index.html",
        p => p.trim_start_matches('/'),
    };
    let Some(file) = Page::get(path) else {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    };
    let tag: String = file.metadata.sha256_hash()[..12]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let tag = format!("W/\"{tag}\"");
    let caching = [(header::ETAG, tag.clone()), (header::CACHE_CONTROL, "no-cache".into())];
    if headers.get(header::IF_NONE_MATCH).is_some_and(|v| v == tag.as_str()) {
        return (StatusCode::NOT_MODIFIED, caching).into_response();
    }
    let kind = match path.rsplit('.').next() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript",
        Some("css") => "text/css",
        Some("wasm") => "application/wasm",
        Some("woff2") => "font/woff2",
        Some("png") => "image/png",
        Some("webmanifest") => "application/manifest+json",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    };
    let kind = [(header::CONTENT_TYPE, kind), (header::VARY, "accept-encoding")];
    // compressed at build time, better than there is time for here
    if accepts_brotli(&headers)
        && let Some(small) = Page::get(&format!("{path}.br"))
    {
        return (caching, kind, [(header::CONTENT_ENCODING, "br")], small.data).into_response();
    }
    (caching, kind, file.data).into_response()
}

fn accepts_brotli(headers: &HeaderMap) -> bool {
    let accepted = headers
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    accepted.split(',').any(|e| e.trim() == "br") // browsers send no weights
}

/// Turns away requests for foreign host names (DNS rebinding) and sets the security headers.
async fn guard(State(app): State<Arc<App>>, request: Request, next: Next) -> Response {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if !known_host(host, &app.config.hostnames) {
        return (
            StatusCode::MISDIRECTED_REQUEST,
            "unknown host name; add it to hostnames in the configuration",
        )
            .into_response();
    }
    let udp = app.udp.address().map(|a| format!(" https://{a}")).unwrap_or_default();
    let policy = format!(
        "default-src 'self'; connect-src 'self'{udp}; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; \
         style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"
    );
    let mut response = next.run(request).await;
    if let Ok(value) = HeaderValue::from_str(&policy) {
        response.headers_mut().insert(header::CONTENT_SECURITY_POLICY, value);
    }
    for (name, value) in [
        // these two enable shared memory, which the WebAssembly threads need
        ("cross-origin-opener-policy", "same-origin"),
        ("cross-origin-embedder-policy", "require-corp"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
    ] {
        response
            .headers_mut()
            .insert(HeaderName::from_static(name), HeaderValue::from_static(value));
    }
    response
}

/// Names an outside web site cannot own: IP addresses, single words, Tailscale's, and configured ones.
fn known_host(host: &str, extra: &[String]) -> bool {
    let name = without_port(host).to_ascii_lowercase();
    let bare = name.trim_start_matches('[').trim_end_matches(']');
    !name.is_empty()
        && (bare.parse::<IpAddr>().is_ok()
            || !name.contains('.')
            || name.ends_with(".ts.net")
            || extra.iter().any(|h| h.eq_ignore_ascii_case(&name)))
}

fn without_port(host: &str) -> &str {
    match host.rsplit_once(':') {
        Some((name, port)) if port.bytes().all(|b| b.is_ascii_digit()) => name,
        _ => host,
    }
}

fn same_origin(headers: &HeaderMap) -> bool {
    let get = |name| headers.get(name).and_then(|v| v.to_str().ok());
    let (Some(origin), Some(host)) = (get(header::ORIGIN), get(header::HOST)) else {
        return false;
    };
    origin
        .split_once("://")
        .is_some_and(|(_, o)| o.eq_ignore_ascii_case(host))
}

#[cfg(test)]
mod tests;
