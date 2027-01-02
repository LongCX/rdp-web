use super::*;
use crate::identify::tests::{Kind, serve};
use axum::body::Bytes;
use futures_util::{SinkExt, StreamExt};
use std::net::SocketAddr;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{Error, Message, client::IntoClientRequest},
};

/// Starts a gateway that looks for machines at the address and the port of `target` only.
async fn gateway(target: SocketAddr) -> SocketAddr {
    let config = crate::config::parse(&format!(
        "hostnames = ['rdp.example.com']\nudp = '127.0.0.1:0'\nnetworks = ['127.0.0.1/32']\nports = [{}]",
        target.port()
    ))
    .unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app(config)).await });
    address
}

async fn echo_server() -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((mut tcp, _)) = listener.accept().await {
            tokio::spawn(async move {
                let (mut r, mut w) = tcp.split();
                tokio::io::copy(&mut r, &mut w).await
            });
        }
    });
    address
}

fn request(gateway: SocketAddr, port: u16, origin: Option<&str>) -> axum::http::Request<()> {
    let mut r = format!("ws://{gateway}/rdp/127.0.0.1/{port}")
        .into_client_request()
        .unwrap();
    if let Some(o) = origin {
        r.headers_mut().insert("origin", o.parse().unwrap());
    }
    r
}

#[tokio::test]
async fn bytes_survive_both_ways() {
    let target = echo_server().await;
    let gw = gateway(target).await;
    let (ws, _) = connect_async(request(gw, target.port(), Some(&format!("http://{gw}"))))
        .await
        .unwrap();
    let (mut tx, mut rx) = ws.split();
    let sent: Vec<u8> = (0..3_000_000u32).map(|i| (i * 7 % 251) as u8).collect();
    let copy = sent.clone();
    tokio::spawn(async move {
        for part in copy.chunks(40_000) {
            tx.send(Message::Binary(Bytes::copy_from_slice(part))).await.unwrap();
        }
        tx
    });
    let mut got = Vec::new();
    while got.len() < sent.len() {
        if let Message::Binary(b) = rx.next().await.unwrap().unwrap() {
            got.extend_from_slice(&b);
        }
    }
    assert!(got == sent);
}

#[tokio::test]
async fn closing_the_browser_closes_the_machine_connection() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let gw = gateway(listener.local_addr().unwrap()).await;
    let (ws, _) = connect_async(request(gw, port, Some(&format!("http://{gw}"))))
        .await
        .unwrap();
    let (mut tcp, _) = listener.accept().await.unwrap();
    drop(ws);
    assert_eq!(tcp.read(&mut [0; 8]).await.unwrap_or(0), 0);
}

#[tokio::test]
async fn closing_the_machine_closes_the_browser_connection() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let gw = gateway(listener.local_addr().unwrap()).await;
    let (mut ws, _) = connect_async(request(gw, port, Some(&format!("http://{gw}"))))
        .await
        .unwrap();
    let (mut tcp, _) = listener.accept().await.unwrap();
    tcp.write_all(b"bye").await.unwrap();
    drop(tcp);
    let mut got = Vec::new();
    while let Some(Ok(m)) = ws.next().await {
        match m {
            Message::Binary(b) => got.extend_from_slice(&b),
            Message::Close(_) => break,
            _ => {}
        }
    }
    assert_eq!(got, b"bye");
}

#[tokio::test]
async fn unreachable_machine_gives_a_reason() {
    let target = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap(); // closed again
    let gw = gateway(target).await;
    let (mut ws, _) = connect_async(request(gw, target.port(), Some(&format!("http://{gw}"))))
        .await
        .unwrap();
    let Some(Ok(Message::Close(Some(frame)))) = ws.next().await else {
        panic!("no close reason")
    };
    assert_eq!(u16::from(frame.code), 4502);
    assert!(frame.reason.contains("refused"));
}

#[tokio::test]
async fn only_our_page_and_only_remote_desktop() {
    let target = echo_server().await;
    let gw = gateway(target).await;
    let own = format!("http://{gw}");
    for (port, origin, status) in [
        (target.port(), Some("https://evil.example"), 403),
        (target.port(), None, 403),
        (22, Some(own.as_str()), 404),
    ] {
        match connect_async(request(gw, port, origin)).await {
            Err(Error::Http(r)) => assert_eq!(r.status(), status),
            other => panic!("{port} {origin:?}: {:?}", other.map(|_| ())),
        }
    }
}

#[tokio::test]
async fn foreign_host_names_are_turned_away() {
    let gw = gateway(echo_server().await).await;
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    for (host, status) in [
        ("evil.example", 421),
        ("evil.example:8080", 421),
        ("notts.net", 421),
        ("rdp.example.com", 200),
        ("gateway.tail1234.ts.net", 200),
        ("gateway:8080", 200),
        ("100.64.0.1:8080", 200),
        ("[::1]:8080", 200),
    ] {
        let r = http
            .get(format!("http://{gw}/api/machines"))
            .header("host", host)
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), status, "{host}");
    }
}

#[tokio::test]
async fn page_is_served_isolated_and_cached() {
    let gw = gateway(echo_server().await).await;
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let r = http.get(format!("http://{gw}/")).send().await.unwrap();
    assert_eq!(r.headers()["content-type"], "text/html; charset=utf-8");
    assert_eq!(r.headers()["cross-origin-embedder-policy"], "require-corp");
    assert!(r.headers().get("content-encoding").is_none());
    let small = http
        .get(format!("http://{gw}/"))
        .header("accept-encoding", "gzip, deflate, br, zstd")
        .send()
        .await
        .unwrap();
    assert_eq!(small.headers()["content-encoding"], "br");
    assert_eq!(small.headers()["content-type"], "text/html; charset=utf-8");
    assert!(small.bytes().await.unwrap().len() < 6000);
    let tag = r.headers()["etag"].clone();
    let again = http
        .get(format!("http://{gw}/"))
        .header("if-none-match", tag)
        .send()
        .await
        .unwrap();
    assert_eq!(again.status(), 304);
    assert_eq!(
        http.get(format!("http://{gw}/../Cargo.toml"))
            .send()
            .await
            .unwrap()
            .status(),
        404
    );
}

async fn udp_ticket(gw: SocketAddr, port: u16, origin: &str) -> Result<(String, [u8; 32]), u16> {
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let r = http
        .post(format!("http://{gw}/api/udp/127.0.0.1/{port}"))
        .header("origin", origin)
        .send()
        .await
        .unwrap();
    if r.status() != 200 {
        return Err(r.status().as_u16());
    }
    let ticket: serde_json::Value = serde_json::from_slice(&r.bytes().await.unwrap()).unwrap();
    let hash: Vec<u8> = serde_json::from_value(ticket["hash"].clone()).unwrap();
    Ok((ticket["url"].as_str().unwrap().into(), hash.try_into().unwrap()))
}

async fn webtransport(url: &str, hash: [u8; 32]) -> Result<wtransport::Connection, String> {
    let config = wtransport::ClientConfig::builder()
        .with_bind_address("127.0.0.1:0".parse().unwrap())
        .with_server_certificate_hashes([wtransport::tls::Sha256Digest::new(hash)])
        .build();
    let endpoint = wtransport::Endpoint::client(config).unwrap();
    endpoint.connect(url).await.map_err(|e| e.to_string())
}

#[tokio::test]
async fn udp_carries_the_same_bytes_and_a_ticket_works_once() {
    let target = echo_server().await;
    let gw = gateway(target).await;
    let (url, hash) = udp_ticket(gw, target.port(), &format!("http://{gw}")).await.unwrap();
    let connection = webtransport(&url, hash).await.unwrap();
    let (mut tx, mut rx) = connection.open_bi().await.unwrap().await.unwrap();
    let sent: Vec<u8> = (0..3_000_000u32).map(|i| (i * 7 % 251) as u8).collect();
    let copy = sent.clone();
    let writer = tokio::spawn(async move {
        tx.write_all(&copy).await.unwrap();
        tx
    });
    let mut got = vec![0; sent.len()];
    rx.read_exact(&mut got).await.unwrap();
    assert!(got == sent);
    drop(writer);

    assert!(webtransport(&url, hash).await.is_err(), "used twice");
    let made_up = format!("{}/{}", url.rsplit_once('/').unwrap().0, "0".repeat(32));
    assert!(webtransport(&made_up, hash).await.is_err(), "made up");
}

#[tokio::test]
async fn udp_ends_with_the_machine_and_refuses_when_it_is_off() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let gw = gateway(listener.local_addr().unwrap()).await;
    let own = format!("http://{gw}");
    let (url, hash) = udp_ticket(gw, port, &own).await.unwrap();
    let connection = webtransport(&url, hash).await.unwrap();
    let (mut tx, mut rx) = connection.open_bi().await.unwrap().await.unwrap();
    tx.write_all(b"hi").await.unwrap();
    let (mut tcp, _) = listener.accept().await.unwrap();
    tcp.write_all(b"bye").await.unwrap();
    let mut got = [0; 2];
    tcp.read_exact(&mut got).await.unwrap(); // else dropping resets the connection
    drop(tcp);
    let mut got = [0; 8];
    assert_eq!(rx.read(&mut got).await.unwrap(), Some(3));
    assert!(matches!(rx.read(&mut got).await, Ok(None) | Err(_)));

    drop(listener);
    let (url, hash) = udp_ticket(gw, port, &own).await.unwrap();
    assert!(webtransport(&url, hash).await.is_err());
}

#[tokio::test]
async fn udp_tickets_only_for_our_page_and_remote_desktop() {
    let target = echo_server().await;
    let gw = gateway(target).await;
    assert_eq!(udp_ticket(gw, target.port(), "https://evil.example").await, Err(403));
    assert_eq!(udp_ticket(gw, 22, &format!("http://{gw}")).await, Err(404));
}

#[tokio::test]
async fn coming_back_closes_the_same_browsers_old_connection() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let gw = gateway(listener.local_addr().unwrap()).await;
    let connect = async |browser: &str| {
        let mut r = request(gw, port, Some(&format!("http://{gw}")));
        *r.uri_mut() = format!("ws://{gw}/rdp/127.0.0.1/{port}?browser={browser}")
            .parse()
            .unwrap();
        let ws = connect_async(r).await.unwrap().0;
        (ws, listener.accept().await.unwrap().0)
    };
    let (_a, mut old) = connect("a").await;
    let (_b, mut other) = connect("b").await;
    let (_a2, mut new) = connect("a").await;
    assert_eq!(old.read(&mut [0; 8]).await.unwrap_or(0), 0, "replaced");
    for tcp in [&mut other, &mut new] {
        let mut data = [0; 8];
        let wait = tokio::time::timeout(std::time::Duration::from_millis(200), tcp.read(&mut data));
        assert!(wait.await.is_err(), "still open");
    }
}

#[tokio::test]
async fn the_page_gets_the_machines_that_were_found() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let target = listener.local_addr().unwrap();
    serve(listener, Kind::Desktop("DESKTOP-7"), rustls::ALL_VERSIONS);
    let url = format!("http://{}/api/machines", gateway(target).await);
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let mut answer = serde_json::Value::Null;
    for i in 0..100 {
        let body = http.get(&url).send().await.unwrap().bytes().await.unwrap();
        answer = serde_json::from_slice(&body).unwrap();
        assert!(i > 0 || answer["searching"] == true);
        if answer["searching"] == false {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    let machine = &answer["machines"][0];
    assert!(machine["ms"].as_u64().is_some_and(|ms| ms < 500), "{answer}");
    assert_eq!(
        (&machine["name"], &machine["host"]),
        (&"DESKTOP-7".into(), &"127.0.0.1".into())
    );
    assert_eq!(machine["port"], target.port());
    // why one might be missing; where this runs there may be Tailscale or not
    let places = &answer["places"];
    assert_eq!(places["networks"], serde_json::json!(["127.0.0.1/32"]));
    assert_eq!(places["ports"], serde_json::json!([target.port()]));
    assert!(places["tailnet"].is_null() || places["tailnet"].is_array());
}
