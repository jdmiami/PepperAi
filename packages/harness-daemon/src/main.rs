mod config;
mod http_client;
mod hydrator;
mod launcher;
mod mini_browser;
mod network;
mod sha256;
mod wireguard;

use config::HarnessConfig;
use http_client::{http_get_bytes, http_post_json};
use hydrator::ModuleHydrator;
use launcher::{
    current_active_stream, detect_moonlight_binary, launch_stream, new_shared_stream_state,
    stop_active_stream, wireguard_available, ActiveStreamState, SharedStreamState,
    StreamLaunchRequest,
};
use mini_browser::{detect_stage1_profile, gui_kiosk_available, open_mini_browser};
use network::probe_host;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

fn json_escape(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
        .replace('\t', "\\t")
}

fn json_opt_string(v: Option<&str>) -> String {
    match v {
        Some(s) => format!("\"{}\"", json_escape(s)),
        None => "null".to_string(),
    }
}

fn json_opt_u32(v: Option<u32>) -> String {
    match v {
        Some(n) => n.to_string(),
        None => "null".to_string(),
    }
}

fn active_stream_fields_json(s: &ActiveStreamState) -> String {
    format!(
        r#""sessionId":"{}","protocol":"{}","host":"{}","appTitle":"{}","pid":{},"binary":{},"wireguardActive":{},"startedAtUnix":{},"commandPreview":"{}""#,
        json_escape(&s.session_id),
        json_escape(&s.protocol),
        json_escape(&s.host),
        json_escape(&s.app_title),
        json_opt_u32(s.pid),
        json_opt_string(s.binary.as_deref()),
        s.wireguard_active,
        s.started_at_unix,
        json_escape(&s.command_preview),
    )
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

fn find_json_value_start<'a>(body: &'a str, key: &str) -> Option<&'a str> {
    let needle = format!("\"{}\"", key);
    let mut search_from = 0usize;
    while let Some(rel) = body[search_from..].find(&needle) {
        let after_key = &body[search_from + rel + needle.len()..];
        let trimmed = after_key.trim_start();
        if let Some(after_colon) = trimmed.strip_prefix(':') {
            return Some(after_colon.trim_start());
        }
        search_from += rel + needle.len();
    }
    None
}

fn extract_json_field(body: &str, key: &str) -> Option<String> {
    let after = find_json_value_start(body, key)?;
    let stripped = after.strip_prefix('"')?;

    let mut out = String::new();
    let mut chars = stripped.chars();
    while let Some(ch) = chars.next() {
        match ch {
            '"' => return Some(out),
            '\\' => match chars.next()? {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                '/' => out.push('/'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                other => out.push(other),
            },
            other => out.push(other),
        }
    }
    None
}

fn extract_json_u32(body: &str, key: &str) -> Option<u32> {
    let after = find_json_value_start(body, key)?;
    if after.starts_with('"') {
        let s = extract_json_field(body, key)?;
        return s.trim().parse::<u32>().ok();
    }
    let digits: String = after
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    if digits.is_empty() {
        return None;
    }
    digits.parse::<u32>().ok()
}

fn read_http_request(stream: &mut TcpStream) -> Option<String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut data = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let mut header_end: Option<usize> = None;
    let mut content_length: usize = 0;

    const MAX_REQ_BYTES: usize = 64 * 1024;
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                data.extend_from_slice(&chunk[..n]);
                if header_end.is_none() {
                    if let Some(pos) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = Some(pos + 4);
                        let headers = String::from_utf8_lossy(&data[..pos]);
                        for line in headers.lines() {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.trim().eq_ignore_ascii_case("content-length") {
                                    content_length = v.trim().parse::<usize>().unwrap_or(0);
                                }
                            }
                        }
                    }
                }
                if let Some(end) = header_end {
                    if data.len() >= end.saturating_add(content_length) {
                        break;
                    }
                }
                if data.len() >= MAX_REQ_BYTES {
                    break;
                }
            }
            Err(_) => break,
        }
    }

    if data.is_empty() {
        return None;
    }
    Some(String::from_utf8_lossy(&data).into_owned())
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
    stream_state: SharedStreamState,
    run_dir: PathBuf,
) {
    let Some(req) = read_http_request(&mut stream) else {
        return;
    };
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
            let gui_available = gui_kiosk_available();
            let stage1_profile = detect_stage1_profile(gui_available);
            let moonlight = detect_moonlight_binary();
            let moonlight_available = moonlight.is_some();
            let moonlight_binary = moonlight.as_ref().map(|m| m.name.as_str());
            let wg_available = wireguard_available();
            let active_stream_json = match current_active_stream(&stream_state) {
                Some(ref s) => format!("{{{}}}", active_stream_fields_json(s)),
                None => "null".to_string(),
            };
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
                r#"{{"deviceId":"{}","controlPlaneUrl":"{}","online":{},"latencyMs":{},"bootMode":"{}","cpuCores":{},"cpuModel":"{}","memoryTotalMb":{},"interfaces":[{}],"hydratedModuleCount":{},"guiKioskAvailable":{},"stage1Profile":"{}","moonlightAvailable":{},"moonlightBinary":{},"wireguardAvailable":{},"activeStream":{}}}"#,
                json_escape(&cfg.device_id),
                json_escape(&cfg.control_plane_url),
                probe.online,
                latency,
                json_escape(&probe.boot_mode),
                probe.cpu_cores,
                json_escape(&probe.cpu_model),
                probe.memory_total_mb,
                ifaces_json,
                loaded_count,
                gui_available,
                stage1_profile,
                moonlight_available,
                json_opt_string(moonlight_binary),
                wg_available,
                active_stream_json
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
            let req = StreamLaunchRequest {
                session_id: extract_json_field(body, "sessionId").unwrap_or_default(),
                protocol: extract_json_field(body, "protocol")
                    .unwrap_or_else(|| "local-ram".to_string()),
                host: extract_json_field(body, "host").unwrap_or_else(|| "127.0.0.1".to_string()),
                app_title: extract_json_field(body, "appTitle")
                    .unwrap_or_else(|| "Pepper App".to_string()),
                wg_config_b64: extract_json_field(body, "wgConfigB64"),
                fps: extract_json_u32(body, "fps"),
                resolution: extract_json_field(body, "resolution"),
                bitrate_kbps: extract_json_u32(body, "bitrateKbps"),
                codec: extract_json_field(body, "codec"),
            };
            let probe = probe_host(&cfg.control_plane_url);
            match launch_stream(&req, probe.memory_total_mb, &run_dir, &stream_state) {
                Ok(decision) => {
                    let json = format!(
                        r#"{{"sessionId":"{}","protocol":"{}","launchedNative":{},"wireguardActive":{},"pid":{},"binary":{},"commandPreview":"{}","note":"{}"}}"#,
                        json_escape(&decision.session_id),
                        json_escape(&decision.protocol),
                        decision.launched_native,
                        decision.wireguard_active,
                        json_opt_u32(decision.pid),
                        json_opt_string(decision.binary.as_deref()),
                        json_escape(&decision.command_preview),
                        json_escape(&decision.note)
                    );
                    write_json(&mut stream, "200 OK", &json);
                }
                Err(err) => {
                    let json = format!(
                        r#"{{"error":"{}","launchedNative":false,"wireguardActive":false}}"#,
                        json_escape(&err)
                    );
                    write_json(&mut stream, "400 Bad Request", &json);
                }
            }
        }
        ("GET", "/stream/status") => match current_active_stream(&stream_state) {
            Some(ref s) => {
                let json = format!(r#"{{"active":true,{}}}"#, active_stream_fields_json(s));
                write_json(&mut stream, "200 OK", &json);
            }
            None => {
                write_json(&mut stream, "200 OK", r#"{"active":false}"#);
            }
        },
        ("POST", "/stream/stop") => {
            let outcome = stop_active_stream(&stream_state, &run_dir);
            let json = format!(
                r#"{{"stopped":{},"wireguardDeactivated":{},"note":"{}"}}"#,
                outcome.stopped,
                outcome.wireguard_deactivated,
                json_escape(&outcome.note)
            );
            write_json(&mut stream, "200 OK", &json);
        }
        ("POST", "/mini-browser/open") => {
            let raw_url = extract_json_field(body, "url").unwrap_or_default();
            match open_mini_browser(&raw_url) {
                Ok(outcome) => {
                    let json = format!(
                        r#"{{"launched":{},"url":"{}","mode":"{}","note":"{}"}}"#,
                        outcome.launched,
                        json_escape(&outcome.url),
                        outcome.mode,
                        json_escape(&outcome.note)
                    );
                    write_json(&mut stream, "200 OK", &json);
                }
                Err(err) => {
                    let json = format!(
                        r#"{{"launched":false,"url":"","mode":"browser-fallback","error":"{}","note":"{}"}}"#,
                        json_escape(&err),
                        json_escape(&err)
                    );
                    write_json(&mut stream, "400 Bad Request", &json);
                }
            }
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
    let stream_state = new_shared_stream_state();
    let run_dir = wireguard::default_run_dir();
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
        let stream_state = Arc::clone(&stream_state);
        let run_dir = run_dir.clone();
        thread::spawn(move || handle_client(stream, cfg, hydrator, stream_state, run_dir));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::launcher::ActiveStreamHandle;
    use std::process::{Command, Stdio};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_run_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("pepperai-main-test-{}-{}", tag, nanos))
    }

    fn send_request_with_state(
        req: &str,
        stream_state: SharedStreamState,
        run_dir: PathBuf,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral test port");
        let addr = listener.local_addr().unwrap();
        let cfg = Arc::new(HarnessConfig {
            control_plane_url: "http://127.0.0.1:1".to_string(),
            bind_addr: addr.to_string(),
            modules_dir: PathBuf::from("/tmp/pepperai-main-test-modules"),
            device_id: "test-device".to_string(),
        });
        let hydrator = Arc::new(Mutex::new(ModuleHydrator::new(cfg.modules_dir.clone())));

        let server_handle = thread::spawn(move || {
            if let Ok((stream, _)) = listener.accept() {
                handle_client(stream, cfg, hydrator, stream_state, run_dir);
            }
        });

        let mut client = TcpStream::connect(addr).expect("connect to test handler");
        client.write_all(req.as_bytes()).unwrap();
        let mut resp = String::new();
        client.read_to_string(&mut resp).unwrap();
        let _ = server_handle.join();
        resp
    }

    fn send_request(req: &str) -> String {
        let run_dir = test_run_dir("single");
        let resp = send_request_with_state(req, new_shared_stream_state(), run_dir.clone());
        let _ = std::fs::remove_dir_all(&run_dir);
        resp
    }

    #[test]
    fn extracts_escaped_json_url_and_numeric_fields() {
        let body = r#"{"url":"https:\/\/chatgpt.com\/?model=auto","fps":60,"bitrateKbps":12000,"port":"47989"}"#;
        assert_eq!(
            extract_json_field(body, "url"),
            Some("https://chatgpt.com/?model=auto".to_string())
        );
        assert_eq!(extract_json_u32(body, "fps"), Some(60));
        assert_eq!(extract_json_u32(body, "bitrateKbps"), Some(12000));
        assert_eq!(extract_json_u32(body, "port"), Some(47989));
        assert_eq!(extract_json_u32(body, "missing"), None);
    }

    #[test]
    fn status_reports_gui_kiosk_moonlight_wireguard_and_active_stream() {
        let resp = send_request("GET /status HTTP/1.1\r\nHost: localhost\r\n\r\n");
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        assert!(resp.contains("\"guiKioskAvailable\":"));
        assert!(
            resp.contains("\"stage1Profile\":\"gui\"")
                || resp.contains("\"stage1Profile\":\"headless\"")
        );
        assert!(resp.contains("\"moonlightAvailable\":"));
        assert!(resp.contains("\"moonlightBinary\":"));
        assert!(resp.contains("\"wireguardAvailable\":"));
        assert!(resp.contains("\"activeStream\":null"));
    }

    #[test]
    fn stream_status_and_stop_manage_live_process_and_cleanup() {
        let stream_state = new_shared_stream_state();
        let run_dir = test_run_dir("stream-lifecycle");

        // Initially inactive
        let initial = send_request_with_state(
            "GET /stream/status HTTP/1.1\r\nHost: localhost\r\n\r\n",
            Arc::clone(&stream_state),
            run_dir.clone(),
        );
        assert!(initial.starts_with("HTTP/1.1 200 OK"));
        assert!(initial.ends_with(r#"{"active":false}"#));

        // Spawn a benign background child process to verify live PID tracking + clean kill
        let child = Command::new("sleep")
            .arg("30")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn sleep helper for test");
        let child_pid = child.id();

        {
            let mut guard = stream_state.lock().unwrap();
            *guard = Some(ActiveStreamHandle {
                state: ActiveStreamState {
                    session_id: "sess-live-42".to_string(),
                    protocol: "moonlight-wireguard".to_string(),
                    host: "10.99.42.2".to_string(),
                    app_title: "Minecraft".to_string(),
                    pid: Some(child_pid),
                    binary: Some("moonlight-qt".to_string()),
                    wireguard_active: false,
                    started_at_unix: 1700000000,
                    command_preview: "moonlight-qt stream --video-codec H.264 10.99.42.2 Minecraft"
                        .to_string(),
                },
                child: Some(child),
                run_dir: run_dir.clone(),
            });
        }

        // GET /stream/status reflects active stream & PID
        let active_resp = send_request_with_state(
            "GET /stream/status HTTP/1.1\r\nHost: localhost\r\n\r\n",
            Arc::clone(&stream_state),
            run_dir.clone(),
        );
        assert!(active_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(active_resp.contains(r#""active":true"#));
        assert!(active_resp.contains(r#""sessionId":"sess-live-42""#));
        assert!(active_resp.contains(&format!(r#""pid":{}"#, child_pid)));

        // GET /status embeds the activeStream object
        let status_resp = send_request_with_state(
            "GET /status HTTP/1.1\r\nHost: localhost\r\n\r\n",
            Arc::clone(&stream_state),
            run_dir.clone(),
        );
        assert!(status_resp.contains(r#""activeStream":{"sessionId":"sess-live-42""#));

        // POST /stream/stop kills child process and returns stopped:true
        let stop_resp = send_request_with_state(
            "POST /stream/stop HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\n\r\n{}",
            Arc::clone(&stream_state),
            run_dir.clone(),
        );
        assert!(stop_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(stop_resp.contains(r#""stopped":true"#));
        assert!(stop_resp.contains(r#""wireguardDeactivated":false"#));

        // GET /stream/status is now inactive again
        let after_resp = send_request_with_state(
            "GET /stream/status HTTP/1.1\r\nHost: localhost\r\n\r\n",
            Arc::clone(&stream_state),
            run_dir.clone(),
        );
        assert!(after_resp.ends_with(r#"{"active":false}"#));

        let _ = std::fs::remove_dir_all(&run_dir);
    }

    #[test]
    fn launch_route_validates_host_and_wg_config_and_returns_preview() {
        let valid_body = r#"{"sessionId":"sess-99","protocol":"moonlight-wireguard","host":"10.99.9.2","appTitle":"Minecraft","fps":60,"resolution":"1280x720","bitrateKbps":12000,"codec":"h264"}"#;
        let valid_req = format!(
            "POST /launch HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{}",
            valid_body.len(),
            valid_body
        );
        let valid_resp = send_request(&valid_req);
        assert!(valid_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(valid_resp.contains(r#""sessionId":"sess-99""#));
        assert!(valid_resp.contains(r#""protocol":"moonlight-wireguard""#));
        assert!(valid_resp.contains(r#""wireguardActive":false"#));
        assert!(valid_resp.contains("10.99.9.2"));

        let bad_host_body =
            r#"{"protocol":"moonlight-wireguard","host":"10.0.0.1;whoami","appTitle":"Minecraft"}"#;
        let bad_host_req = format!(
            "POST /launch HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{}",
            bad_host_body.len(),
            bad_host_body
        );
        let bad_host_resp = send_request(&bad_host_req);
        assert!(bad_host_resp.starts_with("HTTP/1.1 400 Bad Request"));
        assert!(bad_host_resp.contains(r#""launchedNative":false"#));

        // Base64 of "[Interface]\nPostUp = rm -rf /\n" -> rejected
        let bad_wg_body = r#"{"protocol":"moonlight-wireguard","host":"10.99.9.2","appTitle":"Minecraft","wgConfigB64":"W0ludGVyZmFjZV0KUG9zdFVwID0gcm0gLXJmIC8K"}"#;
        let bad_wg_req = format!(
            "POST /launch HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{}",
            bad_wg_body.len(),
            bad_wg_body
        );
        let bad_wg_resp = send_request(&bad_wg_req);
        assert!(bad_wg_resp.starts_with("HTTP/1.1 400 Bad Request"));
        assert!(bad_wg_resp.contains(r#""wireguardActive":false"#));

        // Valid WireGuard config base64 -> accepted, writes 0600 config, cleaned up by POST /stream/stop
        let stream_state = new_shared_stream_state();
        let run_dir = test_run_dir("wg-launch");
        let raw_wg = "[Interface]\nPrivateKey = ERERERERERERERERERERERERERERERERERERERERERE=\nAddress = 10.99.9.1/30\n\n[Peer]\nPublicKey = IsiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIg=\nEndpoint = relay.pepperai.local:51820\nAllowedIPs = 10.99.9.2/32\n";
        let encoded_wg = {
            const TABLE: &[u8; 64] =
                b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            let mut out = String::new();
            for chunk in raw_wg.as_bytes().chunks(3) {
                let b0 = chunk[0] as u32;
                let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
                let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
                let t = (b0 << 16) | (b1 << 8) | b2;
                out.push(TABLE[((t >> 18) & 0x3f) as usize] as char);
                out.push(TABLE[((t >> 12) & 0x3f) as usize] as char);
                out.push(if chunk.len() > 1 { TABLE[((t >> 6) & 0x3f) as usize] as char } else { '=' });
                out.push(if chunk.len() > 2 { TABLE[(t & 0x3f) as usize] as char } else { '=' });
            }
            out
        };
        let wg_launch_body = format!(
            r#"{{"sessionId":"sess-wg-1","protocol":"moonlight-wireguard","host":"10.99.9.2","appTitle":"Minecraft","wgConfigB64":"{}"}}"#,
            encoded_wg
        );
        let wg_launch_req = format!(
            "POST /launch HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{}",
            wg_launch_body.len(),
            wg_launch_body
        );
        let wg_launch_resp =
            send_request_with_state(&wg_launch_req, Arc::clone(&stream_state), run_dir.clone());
        assert!(wg_launch_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(run_dir.join(wireguard::WG_CONFIG_FILENAME).exists());

        let wg_stop_resp = send_request_with_state(
            "POST /stream/stop HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\n\r\n{}",
            Arc::clone(&stream_state),
            run_dir.clone(),
        );
        assert!(wg_stop_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(!run_dir.join(wireguard::WG_CONFIG_FILENAME).exists());
        let _ = std::fs::remove_dir_all(&run_dir);
    }

    #[test]
    fn mini_browser_open_route_validates_and_returns_structured_json() {
        let valid_body = r#"{"url":"https://chatgpt.com"}"#;
        let valid_req = format!(
            "POST /mini-browser/open HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{}",
            valid_body.len(),
            valid_body
        );
        let valid_resp = send_request(&valid_req);
        assert!(valid_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(valid_resp.contains("\"url\":\"https://chatgpt.com\""));
        assert!(
            valid_resp.contains("\"mode\":\"browser-fallback\"")
                || valid_resp.contains("\"mode\":\"chromium-kiosk-popup\"")
        );

        let evil_body = r#"{"url":"javascript:alert(1)"}"#;
        let evil_req = format!(
            "POST /mini-browser/open HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{}",
            evil_body.len(),
            evil_body
        );
        let evil_resp = send_request(&evil_req);
        assert!(evil_resp.starts_with("HTTP/1.1 400 Bad Request"));
        assert!(evil_resp.contains("\"launched\":false"));

        let file_body = r#"{"url":"file:///etc/passwd"}"#;
        let file_req = format!(
            "POST /mini-browser/open HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{}",
            file_body.len(),
            file_body
        );
        let file_resp = send_request(&file_req);
        assert!(file_resp.starts_with("HTTP/1.1 400 Bad Request"));
        assert!(file_resp.contains("\"launched\":false"));

        let shell_body = r#"{"url":"https://chatgpt.com;rm -rf /"}"#;
        let shell_req = format!(
            "POST /mini-browser/open HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{}",
            shell_body.len(),
            shell_body
        );
        let shell_resp = send_request(&shell_req);
        assert!(shell_resp.starts_with("HTTP/1.1 400 Bad Request"));
        assert!(shell_resp.contains("\"launched\":false"));
    }
}
