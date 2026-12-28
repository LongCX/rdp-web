//! Copies bytes between one WebSocket and one TCP connection.

use crate::{config::Machine, sessions::Session};
use axum::extract::ws::{CloseFrame, Message, WebSocket};
use bytes::{Bytes, BytesMut};
use futures_util::{SinkExt, StreamExt};
use std::{io, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::{interval, timeout},
};
use wtransport::{RecvStream, SendStream};

const CONNECT: Duration = Duration::from_secs(10);
const PING: Duration = Duration::from_secs(20);
/// Without even a pong for this long the browser is gone, and its RDP session is let go.
const SILENCE: Duration = Duration::from_secs(60);
const CHUNK: usize = 64 * 1024;

pub async fn run(mut ws: WebSocket, session: Session) {
    let tcp = match connect(&session.machine, &session.who).await {
        Ok(tcp) => tcp,
        Err(why) => {
            // a close reason holds at most 123 bytes
            let reason: String = why.chars().filter(char::is_ascii).take(100).collect();
            let _ = ws
                .send(Message::Close(Some(CloseFrame {
                    code: 4502,
                    reason: reason.into(),
                })))
                .await;
            return;
        }
    };
    finish(&session, copy(ws, tcp)).await;
}

pub async fn connect(machine: &Machine, who: &str) -> Result<TcpStream, String> {
    let target = format!("{}:{}", machine.host, machine.port);
    let why = match timeout(CONNECT, TcpStream::connect((machine.host.as_str(), machine.port))).await {
        Ok(Ok(tcp)) => {
            println!("{who} -> {target}: connected");
            let _ = tcp.set_nodelay(true);
            return Ok(tcp);
        }
        Ok(Err(e)) => e.to_string(),
        Err(_) => "timed out".into(),
    };
    eprintln!("{who} -> {target}: {why}");
    Err(why)
}

/// Copies until either side ends or the browser has come back on another connection.
pub async fn finish(session: &Session, copy: impl Future<Output = io::Result<()>>) {
    let result = tokio::select! {
        r = copy => r,
        () = session.replaced() => Err(io::Error::other("replaced by a new connection")),
    };
    println!(
        "{} -> {}:{}: closed{}",
        session.who,
        session.machine.host,
        session.machine.port,
        result.err().map(|e| format!(" ({e})")).unwrap_or_default()
    );
}

/// For WebTransport, whose streams are plain bytes and whose connection notices a lost browser itself.
pub async fn copy_stream(mut from_page: RecvStream, mut to_page: SendStream, tcp: TcpStream) -> io::Result<()> {
    let (mut from_tcp, mut to_tcp) = tcp.into_split();
    let down = async {
        let mut buffer = vec![0; CHUNK];
        loop {
            match from_tcp.read(&mut buffer).await? {
                0 => break,
                n => to_page.write_all(&buffer[..n]).await.map_err(io::Error::other)?,
            }
        }
        let _ = to_page.finish().await; // returns once the page has everything
        Ok(())
    };
    let up = async {
        let mut buffer = vec![0; CHUNK];
        while let Some(n) = from_page.read(&mut buffer).await.map_err(io::Error::other)? {
            to_tcp.write_all(&buffer[..n]).await?;
        }
        Ok(())
    };
    tokio::select! { r = down => r, r = up => r }
}

async fn copy(ws: WebSocket, tcp: TcpStream) -> io::Result<()> {
    let (mut from_tcp, mut to_tcp) = tcp.into_split();
    let (mut to_ws, mut from_ws) = ws.split();

    // each direction waits for its receiver, so a slow browser slows the sender down
    let down = async {
        let mut buffer = BytesMut::new();
        let mut ping = interval(PING);
        loop {
            buffer.reserve(CHUNK);
            let message = tokio::select! {
                n = from_tcp.read_buf(&mut buffer) => match n? {
                    0 => break,
                    _ => Message::Binary(buffer.split().freeze()),
                },
                _ = ping.tick() => Message::Ping(Bytes::new()),
            };
            to_ws.send(message).await.map_err(io::Error::other)?;
        }
        let _ = to_ws.send(Message::Close(None)).await;
        Ok(())
    };
    let up = async {
        loop {
            match timeout(SILENCE, from_ws.next()).await {
                Err(_) => return Err(io::Error::other("browser stopped answering")),
                Ok(None | Some(Ok(Message::Close(_)))) => return Ok(()),
                Ok(Some(Ok(Message::Binary(data)))) => to_tcp.write_all(&data).await?,
                Ok(Some(Ok(_))) => {}
                Ok(Some(Err(e))) => return Err(io::Error::other(e)),
            }
        }
    };
    tokio::select! { r = down => r, r = up => r }
}
