mod config;
mod http_client;
mod hydrator;
mod launcher;
mod network;
mod sha256;

use config::HarnessConfig;
use http_client::{http_get_bytes, http_post_json};
use hydrator::ModuleHydrator;
use launcher::plan_stream_launch;
use network::probe_host;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;

fn json_escape(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
}

fn write_json(stream: &mut TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status,
        body.len(),
        body
    );
    let _ = stream.write_all(response.as_bytes());
}

fn extract_json_field(body: &str, key: &str) -> Option<String> {
    let needle = format!("\"{}\"", key);
    let idx = body.find(&needle)?;
    let rest = &body[idx + needle.len()..];
    let colon = rest.find(':')?;
    let after = rest[colon + 1..].trim_start();
    if let Some(stripped) = after.strip_prefix('"') {
        let end = stripped.find('"')?;
        Some(stripped[..end].to_string())
    } else {
        None
    }
}

fn announce_online_to_control_plane(cfg: &HarnessConfig) {
    let probe = probe_host(&cfg.control_plane_url);
    let hw = format!(
        "{} ({}c) • {}MB RAM • [{}]",
        probe.cpu_model,
        probe.cpu_cores,
        probe.memory_total_mb,
        probe.interfaces.join(",")
    );
    let payload = format!(
        r#"{{"deviceId":"{}","bootMode":"{}","hardwareSummary":"{}"}}"#,
        json_escape(&cfg.device_id),
        json_escape(&probe.boot_mode),
        json_escape(&hw)
    );
    let url = format!(
        "{}/api/v1/auth/device-handshake",
        cfg.control_plane_url.trim_end_matches('/')
    );
    match http_post_json(&url, &payload) {
        Ok(res) if res.status_code == 200 => {
            println!(
                "[pepper-harnessd] Online handshake OK -> {} ({})",
                url, hw
            );
        }
        Ok(res) => {
            println!(
                "[pepper-harnessd] Handshake returned HTTP {} at {}",
                res.status_code, url
            );
        }
        Err(err) => {
            println!(
                "[pepper-harnessd] Deferred handshake ({}): {}",
                url, err
            );
        }
    }
}

fn handle_client(
    mut stream: TcpStream,
    cfg: Arc<HarnessConfig>,
    hydrator: Arc<Mutex<ModuleHydrator>>,
) {
    let mut buf = [0u8; 16384];
    let Ok(n) = stream.read(&mut buf) else {
        return;
    };
    if n == 0 {
        return;
    }
    let req = String::from_utf8_lossy(&buf[..n]);
    let mut lines = req.lines();
    let request_line = lines.next().unwrap_or("");
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        write_json(
            &mut stream,
            "400 Bad Request",
            r#"{"error":"malformed request"}"#,
        );
        return;
    }
    let method = parts[0];
    let path = parts[1];
    let body = req.split("\r\n\r\n").nth(1).unwrap_or("");

    if method == "OPTIONS" {
        write_json(&mut stream, "204 No Content", "");
        return;
    }

    match (method, path) {
        ("GET", "/health") => {
            write_json(
                &mut stream,
                "200 OK",
                r#"{"status":"ok","service":"pepper-harnessd"}"#,
            );
        }
        ("GET", "/status") => {
            let probe = probe_host(&cfg.control_plane_url);
            let loaded_count = hydrator.lock().map(|h| h.list().len()).unwrap_or(0);
            let ifaces_json = probe
                .interfaces
                .iter()
                .map(|i| format!("\"{}\"", json_escape(i)))
                .collect::<Vec<_>>()
                .join(",");
            let latency = probe
                .latency_ms
                .map(|v| v.to_string())
                .unwrap_or_else(|| "null".to_string());
            let json = format!(
                r#"{{"deviceId":"{}","controlPlaneUrl":"{}","online":{},"latencyMs":{},"bootMode":"{}","cpuCores":{},"cpuModel":"{}","memoryTotalMb":{},"interfaces":[{}],"hydratedModuleCount":{}}}"#,
                json_escape(&cfg.device_id),
                json_escape(&cfg.control_plane_url),
                probe.online,
                latency,
                json_escape(&probe.boot_mode),
                probe.cpu_cores,
                json_escape(&probe.cpu_model),
                probe.memory_total_mb,
                ifaces_json,
                loaded_count
            );
            write_json(&mut stream, "200 OK", &json);
        }
        ("GET", "/modules") => {
            let list = hydrator.lock().map(|h| h.list()).unwrap_or_default();
            let items = list
                .iter()
                .map(|m| {
                    format!(
                        r#"{{"id":"{}","sha256":"{}","mountPath":"{}","bytes":{},"verified":{}}}"#,
                        json_escape(&m.id),
                        json_escape(&m.sha256),
                        json_escape(&m.mount_path.to_string_lossy()),
                        m.bytes,
                        m.verified
                    )
                })
                .collect::<Vec<_>>()
                .join(",");
            write_json(
                &mut stream,
                "200 OK",
                &format!(r#"{{"modules":[{}]}}"#, items),
            );
        }
        ("POST", "/hydrate") => {
            let module_id =
                extract_json_field(body, "moduleId").unwrap_or_else(|| "theme-kid-pack".to_string());
            let expected = extract_json_field(body, "sha256");

            // Stream real module bundle over HTTP from Control Plane when reachable
            let bundle_url = format!(
                "{}/api/v1/modules/bundle/{}",
                cfg.control_plane_url.trim_end_matches('/'),
                module_id
            );
            let payload_bytes = match http_get_bytes(&bundle_url) {
                Ok(resp) if resp.status_code == 200 && !resp.body.is_empty() => resp.body,
                _ => format!("PEPPERAI_MODULE_BUNDLE:{}:0.1.0", module_id).into_bytes(),
            };

            let mut guard = hydrator.lock().unwrap();
            match guard.hydrate_bytes(&module_id, &payload_bytes, expected.as_deref()) {
                Ok(m) => {
                    let json = format!(
                        r#"{{"hydrated":true,"id":"{}","sha256":"{}","mountPath":"{}","bytes":{}}}"#,
                        json_escape(&m.id),
                        json_escape(&m.sha256),
                        json_escape(&m.mount_path.to_string_lossy()),
                        m.bytes
                    );
                    write_json(&mut stream, "200 OK", &json);
                }
                Err(err) => {
                    write_json(
                        &mut stream,
                        "422 Unprocessable Entity",
                        &format!(r#"{{"error":"{}"}}"#, json_escape(&err)),
                    );
                }
            }
        }
        ("POST", "/launch") => {
            let protocol =
                extract_json_field(body, "protocol").unwrap_or_else(|| "local-ram".to_string());
            let host = extract_json_field(body, "host").unwrap_or_else(|| "127.0.0.1".to_string());
            let app =
                extract_json_field(body, "appTitle").unwrap_or_else(|| "Pepper App".to_string());
            let probe = probe_host(&cfg.control_plane_url);
            let decision = plan_stream_launch(&protocol, &host, &app, probe.memory_total_mb);
            let json = format!(
                r#"{{"protocol":"{}","launchedNative":{},"commandPreview":"{}","note":"{}"}}"#,
                json_escape(&decision.protocol),
                decision.launched_native,
                json_escape(&decision.command_preview),
                json_escape(&decision.note)
            );
            write_json(&mut stream, "200 OK", &json);
        }
        _ => {
            write_json(
                &mut stream,
                "404 Not Found",
                r#"{"error":"route not found"}"#,
            );
        }
    }
}

fn main() {
    let cfg = Arc::new(HarnessConfig::from_args());
    let hydrator = Arc::new(Mutex::new(ModuleHydrator::new(cfg.modules_dir.clone())));
    let listener = TcpListener::bind(&cfg.bind_addr)
        .unwrap_or_else(|e| panic!("pepper-harnessd failed to bind {}: {}", cfg.bind_addr, e));

    println!(
        "[pepper-harnessd] Listening on http://{} (control-plane: {})",
        cfg.bind_addr, cfg.control_plane_url
    );

    let cfg_boot = Arc::clone(&cfg);
    thread::spawn(move || announce_online_to_control_plane(&cfg_boot));

    for stream in listener.incoming().flatten() {
        let cfg = Arc::clone(&cfg);
        let hydrator = Arc::clone(&hydrator);
        thread::spawn(move || handle_client(stream, cfg, hydrator));
    }
}
