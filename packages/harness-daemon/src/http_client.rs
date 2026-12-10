//! Zero-dependency HTTP/1.1 client for Stage 1 pepper-harnessd.
//! Enables startup device-online handshake and real over-the-wire module bundle
//! streaming from the Control Plane on plain HTTP/LAN/QEMU endpoints.

use crate::network::extract_host_port;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

#[derive(Debug)]
pub struct HttpResponse {
    pub status_code: u16,
    pub body: Vec<u8>,
}

fn split_url(url: &str) -> Option<(String, String)> {
    let trimmed = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"))?;
    let host_port = extract_host_port(url)?;
    let path = match trimmed.find('/') {
        Some(idx) => trimmed[idx..].to_string(),
        None => "/".to_string(),
    };
    Some((host_port, path))
}

fn send_raw_http(url: &str, method: &str, json_body: Option<&str>) -> Result<HttpResponse, String> {
    if url.starts_with("https://") {
        // Minimal std-only client delegates HTTPS to system curl when present
        return Err("https requires curl fallback".to_string());
    }
    let (host_port, path) = split_url(url).ok_or_else(|| "invalid url".to_string())?;
    let addr = host_port
        .to_socket_addrs()
        .map_err(|e| format!("dns failed: {}", e))?
        .next()
        .ok_or_else(|| "no socket addr".to_string())?;

    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3))
        .map_err(|e| format!("connect failed: {}", e))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let payload = json_body.unwrap_or("");
    let req = if json_body.is_some() {
        format!(
            "{} {} HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            method,
            path,
            host_port,
            payload.len(),
            payload
        )
    } else {
        format!(
            "{} {} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n",
            method, path, host_port
        )
    };

    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("write failed: {}", e))?;

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|e| format!("read failed: {}", e))?;

    let header_end = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| "malformed http response".to_string())?;
    let header_text = String::from_utf8_lossy(&raw[..header_end]);
    let status_code = header_text
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .unwrap_or(500);

    Ok(HttpResponse {
        status_code,
        body: raw[header_end + 4..].to_vec(),
    })
}

pub fn http_get_bytes(url: &str) -> Result<HttpResponse, String> {
    send_raw_http(url, "GET", None)
}

pub fn http_post_json(url: &str, json_body: &str) -> Result<HttpResponse, String> {
    send_raw_http(url, "POST", Some(json_body))
}
