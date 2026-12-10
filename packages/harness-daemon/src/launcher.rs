use crate::mini_browser::find_in_path;
use crate::wireguard;
use std::env;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub const LOW_RAM_THRESHOLD_MB: u64 = 4500;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MoonlightFlavor {
    Qt,
    Embedded,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MoonlightBinary {
    pub path: PathBuf,
    pub name: String,
    pub flavor: MoonlightFlavor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisplayBackend {
    Wayland,
    X11,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClientDecodeProfile {
    pub codec_qt: &'static str,
    pub codec_embedded: &'static str,
    pub fps: u32,
    pub width: u32,
    pub height: u32,
    pub resolution: String,
    pub bitrate_kbps: u32,
    pub low_ram_profile: bool,
}

#[derive(Debug, Clone)]
pub struct StreamLaunchRequest {
    pub session_id: String,
    pub protocol: String,
    pub host: String,
    pub app_title: String,
    pub wg_config_b64: Option<String>,
    pub fps: Option<u32>,
    pub resolution: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub codec: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveStreamState {
    pub session_id: String,
    pub protocol: String,
    pub host: String,
    pub app_title: String,
    pub pid: Option<u32>,
    pub binary: Option<String>,
    pub wireguard_active: bool,
    pub started_at_unix: u64,
    pub command_preview: String,
}

pub struct ActiveStreamHandle {
    pub state: ActiveStreamState,
    pub child: Option<Child>,
    pub run_dir: PathBuf,
}

pub type SharedStreamState = Arc<Mutex<Option<ActiveStreamHandle>>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaunchDecision {
    pub session_id: String,
    pub protocol: String,
    pub launched_native: bool,
    pub wireguard_active: bool,
    pub pid: Option<u32>,
    pub binary: Option<String>,
    pub command_preview: String,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StopStreamOutcome {
    pub stopped: bool,
    pub wireguard_deactivated: bool,
    pub note: String,
}

pub fn new_shared_stream_state() -> SharedStreamState {
    Arc::new(Mutex::new(None))
}

fn unix_timestamp_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Detects native Moonlight binary on PATH (`moonlight-qt` first, then `moonlight`,
/// then `moonlight-embedded`).
pub fn detect_moonlight_binary() -> Option<MoonlightBinary> {
    if let Some(path) = find_in_path("moonlight-qt") {
        return Some(MoonlightBinary {
            path,
            name: "moonlight-qt".to_string(),
            flavor: MoonlightFlavor::Qt,
        });
    }
    if let Some(path) = find_in_path("moonlight") {
        // Alpine 3.21 & desktop Linux package `moonlight-qt` installs `/usr/bin/moonlight`
        // alongside `com.moonlight_stream.Moonlight.desktop`.
        let is_qt_install = Path::new("/usr/share/applications/com.moonlight_stream.Moonlight.desktop")
            .exists()
            || Path::new("/usr/local/share/applications/com.moonlight_stream.Moonlight.desktop")
                .exists();
        return Some(MoonlightBinary {
            path,
            name: "moonlight".to_string(),
            flavor: if is_qt_install {
                MoonlightFlavor::Qt
            } else {
                MoonlightFlavor::Embedded
            },
        });
    }
    if let Some(path) = find_in_path("moonlight-embedded") {
        return Some(MoonlightBinary {
            path,
            name: "moonlight-embedded".to_string(),
            flavor: MoonlightFlavor::Embedded,
        });
    }
    None
}

pub fn wireguard_available() -> bool {
    wireguard::wireguard_available()
}

pub fn detect_active_display() -> Option<DisplayBackend> {
    if env::var("WAYLAND_DISPLAY")
        .ok()
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false)
    {
        return Some(DisplayBackend::Wayland);
    }
    if env::var("DISPLAY")
        .ok()
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false)
    {
        return Some(DisplayBackend::X11);
    }
    None
}

/// Strict regex-free host validator for IPv4, IPv6, and DNS hostnames.
/// Rejects leading `-`, whitespace, control characters, and shell metacharacters.
pub fn validate_stream_host(raw: &str) -> Result<String, String> {
    if raw.is_empty() {
        return Err("Stream host is required".to_string());
    }
    if raw.len() > 253 {
        return Err("Stream host exceeds maximum length (253)".to_string());
    }
    if raw.starts_with('-') {
        return Err("Stream host must not start with '-'".to_string());
    }
    if raw.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Stream host must not contain whitespace or control characters".to_string());
    }
    if raw.chars().any(|c| {
        matches!(
            c,
            ';' | '|'
                | '&'
                | '$'
                | '`'
                | '('
                | ')'
                | '<'
                | '>'
                | '\\'
                | '"'
                | '\''
                | '{'
                | '}'
                | '!'
                | '*'
                | '?'
                | '~'
                | '/'
                | '@'
        )
    }) {
        return Err("Stream host contains disallowed metacharacters".to_string());
    }

    if raw.parse::<Ipv4Addr>().is_ok() {
        return Ok(raw.to_string());
    }

    // Bare or bracketed IPv6 literal
    let ipv6_candidate = if raw.starts_with('[') && raw.ends_with(']') {
        &raw[1..raw.len() - 1]
    } else {
        raw
    };
    if ipv6_candidate.contains(':') {
        if ipv6_candidate.parse::<Ipv6Addr>().is_ok() {
            return Ok(ipv6_candidate.to_string());
        }
        return Err("Stream host is not a valid IPv6 address".to_string());
    }

    // Strict RFC 1123 DNS hostname check
    if raw.starts_with('.') || raw.ends_with('.') {
        return Err("Stream hostname must not start or end with '.'".to_string());
    }
    let mut label_count = 0usize;
    for label in raw.split('.') {
        if label.is_empty() || label.len() > 63 {
            return Err("Stream hostname contains empty or overlong label".to_string());
        }
        if label.starts_with('-') || label.ends_with('-') {
            return Err("Stream hostname labels must not start or end with '-'".to_string());
        }
        if !label
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
        {
            return Err("Stream hostname contains invalid characters".to_string());
        }
        label_count += 1;
    }
    if label_count == 0 {
        return Err("Stream hostname is invalid".to_string());
    }

    Ok(raw.to_string())
}

/// Validates a streaming application title safely before passing to argv.
pub fn validate_app_title(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Application title is required".to_string());
    }
    if trimmed.len() > 128 {
        return Err("Application title exceeds maximum length (128)".to_string());
    }
    if trimmed.starts_with('-') {
        return Err("Application title must not start with '-'".to_string());
    }
    for ch in trimmed.chars() {
        if ch.is_control() {
            return Err("Application title must not contain control characters".to_string());
        }
        if matches!(
            ch,
            ';' | '|'
                | '&'
                | '$'
                | '`'
                | '('
                | ')'
                | '<'
                | '>'
                | '\\'
                | '"'
                | '\''
                | '{'
                | '}'
                | '['
                | ']'
                | '!'
                | '*'
                | '?'
                | '~'
        ) {
            return Err(format!(
                "Application title contains disallowed character '{}'",
                ch
            ));
        }
    }
    Ok(trimmed.to_string())
}

fn parse_resolution(raw: &str) -> Option<(u32, u32)> {
    let trimmed = raw.trim();
    let (w_str, h_str) = trimmed.split_once('x').or_else(|| trimmed.split_once('X'))?;
    let w: u32 = w_str.parse().ok()?;
    let h: u32 = h_str.parse().ok()?;
    if (320..=7680).contains(&w) && (240..=4320).contains(&h) {
        Some((w, h))
    } else {
        None
    }
}

/// Selects a hardware-safe video decode profile based on local RAM & GPU class.
/// - `<= 4500 MB` RAM thin clients (Lenovo IdeaPad 110-15ACL `80TJ`, AMD A6-7310 UVD 4.2):
///   forces hardware H.264 720p60 @ 12000 kbps (`radeonsi` VA-API) so software HEVC/1080p
///   never stalls the APU.
/// - `> 4500 MB` RAM clients: defaults to 1080p60 @ 20000 kbps and honors safe overrides.
pub fn select_decode_profile(
    memory_total_mb: u64,
    req_codec: Option<&str>,
    req_fps: Option<u32>,
    req_resolution: Option<&str>,
    req_bitrate_kbps: Option<u32>,
) -> ClientDecodeProfile {
    if memory_total_mb <= LOW_RAM_THRESHOLD_MB {
        return ClientDecodeProfile {
            codec_qt: "H.264",
            codec_embedded: "h264",
            fps: 60,
            width: 1280,
            height: 720,
            resolution: "1280x720".to_string(),
            bitrate_kbps: 12000,
            low_ram_profile: true,
        };
    }

    let (codec_qt, codec_embedded) = match req_codec
        .map(|s| s.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("hevc") | Some("h265") | Some("h.265") => ("HEVC", "hevc"),
        _ => ("H.264", "h264"),
    };

    let (width, height) = req_resolution
        .and_then(parse_resolution)
        .unwrap_or((1920, 1080));
    let fps = req_fps.unwrap_or(60).clamp(30, 240);
    let bitrate_kbps = req_bitrate_kbps.unwrap_or(20000).clamp(1000, 100_000);

    ClientDecodeProfile {
        codec_qt,
        codec_embedded,
        fps,
        width,
        height,
        resolution: format!("{}x{}", width, height),
        bitrate_kbps,
        low_ram_profile: false,
    }
}

/// Builds exact argv list (NEVER shell-interpolated) for `moonlight-qt` or `moonlight-embedded`.
pub fn build_moonlight_args(
    flavor: MoonlightFlavor,
    profile: &ClientDecodeProfile,
    host: &str,
    app_title: &str,
) -> Vec<String> {
    match flavor {
        MoonlightFlavor::Qt => vec![
            "stream".to_string(),
            "--video-codec".to_string(),
            profile.codec_qt.to_string(),
            "--video-decoder".to_string(),
            "hardware".to_string(),
            "--fps".to_string(),
            profile.fps.to_string(),
            "--resolution".to_string(),
            profile.resolution.clone(),
            "--bitrate".to_string(),
            profile.bitrate_kbps.to_string(),
            host.to_string(),
            app_title.to_string(),
        ],
        MoonlightFlavor::Embedded => {
            let mut args = vec!["stream".to_string()];
            match (profile.width, profile.height) {
                (1280, 720) => args.push("-720".to_string()),
                (1920, 1080) => args.push("-1080".to_string()),
                (3840, 2160) => args.push("-4k".to_string()),
                (w, h) => {
                    args.push("-width".to_string());
                    args.push(w.to_string());
                    args.push("-height".to_string());
                    args.push(h.to_string());
                }
            }
            args.extend([
                "-fps".to_string(),
                profile.fps.to_string(),
                "-bitrate".to_string(),
                profile.bitrate_kbps.to_string(),
                "-codec".to_string(),
                profile.codec_embedded.to_string(),
                "-app".to_string(),
                app_title.to_string(),
                host.to_string(),
            ]);
            args
        }
    }
}

fn format_command_preview(binary_name: &str, args: &[String]) -> String {
    let mut parts = Vec::with_capacity(args.len() + 1);
    parts.push(binary_name.to_string());
    for arg in args {
        if arg.contains(' ') {
            parts.push(format!("\"{}\"", arg));
        } else {
            parts.push(arg.clone());
        }
    }
    parts.join(" ")
}

/// Returns a snapshot of the active stream, reaping any child process that has already exited.
pub fn current_active_stream(slot: &SharedStreamState) -> Option<ActiveStreamState> {
    let Ok(mut guard) = slot.lock() else {
        return None;
    };
    let exited_run_dir = if let Some(handle) = guard.as_mut() {
        if let Some(child) = handle.child.as_mut() {
            match child.try_wait() {
                Ok(Some(_)) => Some((handle.state.wireguard_active, handle.run_dir.clone())),
                _ => None,
            }
        } else {
            None
        }
    } else {
        None
    };

    if let Some((wg_active, run_dir)) = exited_run_dir {
        *guard = None;
        drop(guard);
        if wg_active {
            let _ = wireguard::deactivate_tunnel(&run_dir);
        }
        return None;
    }

    guard.as_ref().map(|h| h.state.clone())
}

/// Cleanly terminates any running Moonlight child process and tears down any ephemeral WireGuard tunnel.
pub fn stop_active_stream(
    slot: &SharedStreamState,
    fallback_run_dir: &Path,
) -> StopStreamOutcome {
    let taken = slot.lock().ok().and_then(|mut g| g.take());

    if let Some(mut handle) = taken {
        let mut killed_pid = None;
        if let Some(mut child) = handle.child.take() {
            let pid = child.id();
            let _ = child.kill();
            let _ = child.wait();
            killed_pid = Some(pid);
        }
        let wg_out = wireguard::deactivate_tunnel(&handle.run_dir);
        let note = match (killed_pid, wg_out.deactivated) {
            (Some(pid), true) => {
                format!("Stopped stream process (pid {}) and deactivated WireGuard tunnel.", pid)
            }
            (Some(pid), false) => {
                format!("Stopped stream process (pid {}). {}", pid, wg_out.note)
            }
            (None, true) => "Cleared active stream state and deactivated WireGuard tunnel.".to_string(),
            (None, false) => format!("Cleared active stream state. {}", wg_out.note),
        };
        return StopStreamOutcome {
            stopped: true,
            wireguard_deactivated: wg_out.deactivated,
            note,
        };
    }

    let wg_out = wireguard::deactivate_tunnel(fallback_run_dir);
    StopStreamOutcome {
        stopped: true,
        wireguard_deactivated: wg_out.deactivated,
        note: if wg_out.deactivated || wg_out.removed_config {
            wg_out.note
        } else {
            "No active stream running.".to_string()
        },
    }
}

pub fn launch_stream_with_env(
    req: &StreamLaunchRequest,
    memory_total_mb: u64,
    run_dir: &Path,
    slot: &SharedStreamState,
    moonlight_bin: Option<MoonlightBinary>,
    active_display: Option<DisplayBackend>,
) -> Result<LaunchDecision, String> {
    let app_title = validate_app_title(&req.app_title)?;
    let session_id = if req.session_id.trim().is_empty() {
        format!("sess-{}", unix_timestamp_secs())
    } else {
        req.session_id.trim().to_string()
    };

    match req.protocol.as_str() {
        "moonlight-wireguard" => {
            let host = validate_stream_host(&req.host)?;
            let profile = select_decode_profile(
                memory_total_mb,
                req.codec.as_deref(),
                req.fps,
                req.resolution.as_deref(),
                req.bitrate_kbps,
            );

            // Stop any prior stream before launching a new one
            let _ = stop_active_stream(slot, run_dir);

            // Activate WireGuard tunnel first if wgConfigB64 was provided
            let mut wireguard_active = false;
            let mut wg_note: Option<String> = None;
            if let Some(wg_b64) = req.wg_config_b64.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let outcome = wireguard::activate_tunnel(wg_b64, run_dir)?;
                wireguard_active = outcome.active;
                wg_note = Some(outcome.note);
            }

            let preview_flavor = moonlight_bin
                .as_ref()
                .map(|b| b.flavor)
                .unwrap_or(MoonlightFlavor::Qt);
            let preview_bin_name = moonlight_bin
                .as_ref()
                .map(|b| b.name.as_str())
                .unwrap_or("moonlight-qt");
            let args = build_moonlight_args(preview_flavor, &profile, &host, &app_title);
            let command_preview = format_command_preview(preview_bin_name, &args);

            if let (Some(bin), Some(display)) = (moonlight_bin.as_ref(), active_display) {
                let mut cmd = Command::new(&bin.path);
                cmd.args(&args)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());

                let libva_driver = if profile.low_ram_profile {
                    "radeonsi".to_string()
                } else {
                    env::var("LIBVA_DRIVER_NAME")
                        .ok()
                        .filter(|v| !v.trim().is_empty())
                        .unwrap_or_else(|| "radeonsi".to_string())
                };
                cmd.env("LIBVA_DRIVER_NAME", libva_driver);

                match display {
                    DisplayBackend::Wayland => {
                        cmd.env("SDL_VIDEODRIVER", "wayland");
                        if bin.flavor == MoonlightFlavor::Qt {
                            cmd.env("QT_QPA_PLATFORM", "wayland");
                        }
                    }
                    DisplayBackend::X11 => {
                        cmd.env("SDL_VIDEODRIVER", "x11");
                    }
                }

                match cmd.spawn() {
                    Ok(child) => {
                        let pid = child.id();
                        let state = ActiveStreamState {
                            session_id: session_id.clone(),
                            protocol: req.protocol.clone(),
                            host: host.clone(),
                            app_title: app_title.clone(),
                            pid: Some(pid),
                            binary: Some(bin.name.clone()),
                            wireguard_active,
                            started_at_unix: unix_timestamp_secs(),
                            command_preview: command_preview.clone(),
                        };
                        if let Ok(mut guard) = slot.lock() {
                            *guard = Some(ActiveStreamHandle {
                                state,
                                child: Some(child),
                                run_dir: run_dir.to_path_buf(),
                            });
                        }
                        let mut note = format!(
                            "Spawned native {} ({} {} @ {}fps, {} kbps VA-API, pid {}).",
                            bin.name,
                            profile.codec_qt,
                            profile.resolution,
                            profile.fps,
                            profile.bitrate_kbps,
                            pid
                        );
                        if let Some(wgn) = wg_note {
                            note.push(' ');
                            note.push_str(&wgn);
                        }
                        return Ok(LaunchDecision {
                            session_id,
                            protocol: req.protocol.clone(),
                            launched_native: true,
                            wireguard_active,
                            pid: Some(pid),
                            binary: Some(bin.name.clone()),
                            command_preview,
                            note,
                        });
                    }
                    Err(err) => {
                        let mut note = format!(
                            "Failed to spawn native {} ({}); returning stream preview.",
                            bin.name, err
                        );
                        if let Some(wgn) = wg_note {
                            note.push(' ');
                            note.push_str(&wgn);
                        }
                        if wireguard_active {
                            if let Ok(mut guard) = slot.lock() {
                                *guard = Some(ActiveStreamHandle {
                                    state: ActiveStreamState {
                                        session_id: session_id.clone(),
                                        protocol: req.protocol.clone(),
                                        host,
                                        app_title,
                                        pid: None,
                                        binary: Some(bin.name.clone()),
                                        wireguard_active,
                                        started_at_unix: unix_timestamp_secs(),
                                        command_preview: command_preview.clone(),
                                    },
                                    child: None,
                                    run_dir: run_dir.to_path_buf(),
                                });
                            }
                        }
                        return Ok(LaunchDecision {
                            session_id,
                            protocol: req.protocol.clone(),
                            launched_native: false,
                            wireguard_active,
                            pid: None,
                            binary: Some(bin.name.clone()),
                            command_preview,
                            note,
                        });
                    }
                }
            }

            // Native binary or display unavailable: return clean preview without spawning
            let detected_name = moonlight_bin.map(|b| b.name);
            if wireguard_active {
                if let Ok(mut guard) = slot.lock() {
                    *guard = Some(ActiveStreamHandle {
                        state: ActiveStreamState {
                            session_id: session_id.clone(),
                            protocol: req.protocol.clone(),
                            host,
                            app_title,
                            pid: None,
                            binary: detected_name.clone(),
                            wireguard_active,
                            started_at_unix: unix_timestamp_secs(),
                            command_preview: command_preview.clone(),
                        },
                        child: None,
                        run_dir: run_dir.to_path_buf(),
                    });
                }
            }
            let reason = match (&detected_name, active_display) {
                (None, _) => "Moonlight native binary not installed on this host",
                (Some(_), None) => "No active Wayland or X11 display session detected",
                _ => "Native spawn skipped",
            };
            let mut note = format!(
                "{}; prepared {} {} @ {}fps ({} kbps) VA-API launch command preview.",
                reason, profile.codec_qt, profile.resolution, profile.fps, profile.bitrate_kbps
            );
            if let Some(wgn) = wg_note {
                note.push(' ');
                note.push_str(&wgn);
            }

            Ok(LaunchDecision {
                session_id,
                protocol: req.protocol.clone(),
                launched_native: false,
                wireguard_active,
                pid: None,
                binary: detected_name,
                command_preview,
                note,
            })
        }
        "webrtc-selkies" => {
            let host = validate_stream_host(&req.host)?;
            let profile = select_decode_profile(
                memory_total_mb,
                req.codec.as_deref(),
                req.fps,
                req.resolution.as_deref(),
                req.bitrate_kbps,
            );
            let _ = stop_active_stream(slot, run_dir);
            let command_preview = format!(
                "cage-webview --webrtc --codec={} --fps={} --resolution={} {}",
                profile.codec_embedded, profile.fps, profile.resolution, host
            );
            Ok(LaunchDecision {
                session_id,
                protocol: req.protocol.clone(),
                launched_native: true,
                wireguard_active: false,
                pid: None,
                binary: Some("chromium".to_string()),
                command_preview,
                note: format!(
                    "Streaming via hardware-decoded WebRTC ({} {} @ {}fps) inside Pepper Console Shell.",
                    profile.codec_qt, profile.resolution, profile.fps
                ),
            })
        }
        _ => {
            let _ = stop_active_stream(slot, run_dir);
            Ok(LaunchDecision {
                session_id,
                protocol: "local-ram".to_string(),
                launched_native: true,
                wireguard_active: false,
                pid: None,
                binary: None,
                command_preview: format!("pepper-local-sandbox --app \"{}\"", app_title),
                note: "Running zero-cost Tier 0 experience directly from thin-client RAM."
                    .to_string(),
            })
        }
    }
}

pub fn launch_stream(
    req: &StreamLaunchRequest,
    memory_total_mb: u64,
    run_dir: &Path,
    slot: &SharedStreamState,
) -> Result<LaunchDecision, String> {
    launch_stream_with_env(
        req,
        memory_total_mb,
        run_dir,
        slot,
        detect_moonlight_binary(),
        detect_active_display(),
    )
}

#[cfg(test)]
mod tests {
    use super::{
        build_moonlight_args, current_active_stream, launch_stream_with_env,
        new_shared_stream_state, select_decode_profile, stop_active_stream, validate_app_title,
        validate_stream_host, DisplayBackend, MoonlightBinary, MoonlightFlavor,
        StreamLaunchRequest,
    };
    use std::path::PathBuf;

    #[test]
    fn validates_ipv4_ipv6_and_hostnames_and_rejects_injections() {
        assert_eq!(validate_stream_host("10.99.42.2").unwrap(), "10.99.42.2");
        assert_eq!(validate_stream_host("192.168.1.50").unwrap(), "192.168.1.50");
        assert_eq!(validate_stream_host("2001:db8::1").unwrap(), "2001:db8::1");
        assert_eq!(validate_stream_host("[2001:db8::1]").unwrap(), "2001:db8::1");
        assert_eq!(
            validate_stream_host("sunshine-gpu-01.pepperai.local").unwrap(),
            "sunshine-gpu-01.pepperai.local"
        );
        assert_eq!(validate_stream_host("localhost").unwrap(), "localhost");

        let bad_hosts = [
            "",
            "-flag",
            "--video-decoder=software",
            "10.0.0.1;rm -rf /",
            "10.0.0.1|whoami",
            "10.0.0.1 && id",
            "host name",
            "host\nnewline",
            "$(whoami).evil.com",
            "bad..host",
            ".leadingdot.com",
            "trailingdot.com.",
            "-badlabel.com",
            "bad-.com",
            "http://10.0.0.1",
            "user@10.0.0.1",
            "not::valid::ipv6::addr",
        ];
        for bad in bad_hosts {
            assert!(
                validate_stream_host(bad).is_err(),
                "expected host to be rejected: {:?}",
                bad
            );
        }
    }

    #[test]
    fn validates_app_titles_safely() {
        assert_eq!(validate_app_title("Minecraft").unwrap(), "Minecraft");
        assert_eq!(
            validate_app_title("Steam Big Picture").unwrap(),
            "Steam Big Picture"
        );
        assert_eq!(validate_app_title("Blender 4.2").unwrap(), "Blender 4.2");

        assert!(validate_app_title("").is_err());
        assert!(validate_app_title("   ").is_err());
        assert!(validate_app_title("-flag").is_err());
        assert!(validate_app_title("Game;rm -rf /").is_err());
        assert!(validate_app_title("Game$(id)").is_err());
        assert!(validate_app_title("Game\nEvil").is_err());
    }

    #[test]
    fn builds_lenovo_4gb_forced_720p60_h264_argv_for_qt_and_embedded() {
        // Lenovo IdeaPad 110-15ACL (80TJ): 3584MB usable RAM -> forces H.264 720p60 12000kbps even if HEVC/4K requested
        let prof = select_decode_profile(3584, Some("hevc"), Some(120), Some("3840x2160"), Some(45000));
        assert!(prof.low_ram_profile);
        assert_eq!(prof.codec_qt, "H.264");
        assert_eq!(prof.codec_embedded, "h264");
        assert_eq!(prof.fps, 60);
        assert_eq!(prof.resolution, "1280x720");
        assert_eq!(prof.bitrate_kbps, 12000);

        let qt_args = build_moonlight_args(MoonlightFlavor::Qt, &prof, "10.99.0.2", "Minecraft");
        assert_eq!(
            qt_args,
            vec![
                "stream",
                "--video-codec",
                "H.264",
                "--video-decoder",
                "hardware",
                "--fps",
                "60",
                "--resolution",
                "1280x720",
                "--bitrate",
                "12000",
                "10.99.0.2",
                "Minecraft",
            ]
        );

        let emb_args =
            build_moonlight_args(MoonlightFlavor::Embedded, &prof, "10.99.0.2", "Minecraft");
        assert_eq!(
            emb_args,
            vec![
                "stream",
                "-720",
                "-fps",
                "60",
                "-bitrate",
                "12000",
                "-codec",
                "h264",
                "-app",
                "Minecraft",
                "10.99.0.2",
            ]
        );
    }

    #[test]
    fn builds_high_ram_1080p60_20000kbps_argv_for_over_4500mb_clients() {
        let prof = select_decode_profile(8192, None, None, None, None);
        assert!(!prof.low_ram_profile);
        assert_eq!(prof.codec_qt, "H.264");
        assert_eq!(prof.fps, 60);
        assert_eq!(prof.resolution, "1920x1080");
        assert_eq!(prof.bitrate_kbps, 20000);

        let qt_args = build_moonlight_args(
            MoonlightFlavor::Qt,
            &prof,
            "10.99.0.2",
            "Steam Big Picture",
        );
        assert_eq!(
            qt_args,
            vec![
                "stream",
                "--video-codec",
                "H.264",
                "--video-decoder",
                "hardware",
                "--fps",
                "60",
                "--resolution",
                "1920x1080",
                "--bitrate",
                "20000",
                "10.99.0.2",
                "Steam Big Picture",
            ]
        );

        let emb_args = build_moonlight_args(
            MoonlightFlavor::Embedded,
            &prof,
            "10.99.0.2",
            "Steam Big Picture",
        );
        assert_eq!(
            emb_args,
            vec![
                "stream",
                "-1080",
                "-fps",
                "60",
                "-bitrate",
                "20000",
                "-codec",
                "h264",
                "-app",
                "Steam Big Picture",
                "10.99.0.2",
            ]
        );
    }

    #[test]
    fn returns_preview_when_binary_or_display_missing_and_stops_cleanly() {
        let slot = new_shared_stream_state();
        let run_dir = std::env::temp_dir().join("pepperai-launcher-preview-test");
        let req = StreamLaunchRequest {
            session_id: "sess-test-1".to_string(),
            protocol: "moonlight-wireguard".to_string(),
            host: "10.99.10.2".to_string(),
            app_title: "Minecraft".to_string(),
            wg_config_b64: None,
            fps: None,
            resolution: None,
            bitrate_kbps: None,
            codec: None,
        };

        let preview_no_bin =
            launch_stream_with_env(&req, 3584, &run_dir, &slot, None, Some(DisplayBackend::Wayland))
                .unwrap();
        assert!(!preview_no_bin.launched_native);
        assert!(!preview_no_bin.wireguard_active);
        assert!(preview_no_bin
            .command_preview
            .contains("--video-codec H.264 --video-decoder hardware --fps 60 --resolution 1280x720 --bitrate 12000"));
        assert!(current_active_stream(&slot).is_none());

        let preview_no_display = launch_stream_with_env(
            &req,
            8192,
            &run_dir,
            &slot,
            Some(MoonlightBinary {
                path: PathBuf::from("/usr/bin/moonlight-qt"),
                name: "moonlight-qt".to_string(),
                flavor: MoonlightFlavor::Qt,
            }),
            None,
        )
        .unwrap();
        assert!(!preview_no_display.launched_native);
        assert_eq!(preview_no_display.binary.as_deref(), Some("moonlight-qt"));
        assert!(preview_no_display
            .command_preview
            .contains("--resolution 1920x1080 --bitrate 20000"));

        let stop = stop_active_stream(&slot, &run_dir);
        assert!(stop.stopped);
        assert!(!stop.wireguard_deactivated);
    }

    #[test]
    fn spawns_native_child_process_tracks_pid_and_stops_cleanly() {
        let slot = new_shared_stream_state();
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let run_dir = std::env::temp_dir().join(format!("pepperai-launcher-spawn-{}", nanos));
        std::fs::create_dir_all(&run_dir).unwrap();

        // Create an executable mock moonlight-qt script that sleeps until killed and logs its env/argv
        let mock_bin = run_dir.join("moonlight-qt");
        let log_file = run_dir.join("invoked.txt");
        let script = format!(
            "#!/bin/sh\nprintf 'LIBVA=%s SDL=%s QT=%s ARGS=%s\\n' \"$LIBVA_DRIVER_NAME\" \"$SDL_VIDEODRIVER\" \"$QT_QPA_PLATFORM\" \"$*\" > \"{}\"\nexec sleep 30\n",
            log_file.display()
        );
        std::fs::write(&mock_bin, script).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&mock_bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        }

        let req = StreamLaunchRequest {
            session_id: "sess-native-80tj".to_string(),
            protocol: "moonlight-wireguard".to_string(),
            host: "10.99.80.2".to_string(),
            app_title: "Minecraft".to_string(),
            wg_config_b64: None,
            fps: Some(120),
            resolution: Some("1920x1080".to_string()),
            bitrate_kbps: Some(40000),
            codec: Some("hevc".to_string()),
        };

        let decision = launch_stream_with_env(
            &req,
            3584,
            &run_dir,
            &slot,
            Some(MoonlightBinary {
                path: mock_bin,
                name: "moonlight-qt".to_string(),
                flavor: MoonlightFlavor::Qt,
            }),
            Some(DisplayBackend::Wayland),
        )
        .expect("native spawn should succeed");

        assert!(decision.launched_native);
        assert!(decision.pid.is_some());
        assert_eq!(decision.binary.as_deref(), Some("moonlight-qt"));

        let active = current_active_stream(&slot).expect("active stream should be tracked");
        assert_eq!(active.session_id, "sess-native-80tj");
        assert_eq!(active.pid, decision.pid);
        assert_eq!(active.host, "10.99.80.2");

        // Wait briefly for mock script to write its env/argv log
        for _ in 0..20 {
            if log_file.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        let logged = std::fs::read_to_string(&log_file).unwrap_or_default();
        assert!(logged.contains("LIBVA=radeonsi"));
        assert!(logged.contains("SDL=wayland"));
        assert!(logged.contains("QT=wayland"));
        assert!(logged.contains("--video-codec H.264 --video-decoder hardware --fps 60 --resolution 1280x720 --bitrate 12000 10.99.80.2 Minecraft"));

        let stop = stop_active_stream(&slot, &run_dir);
        assert!(stop.stopped);
        assert!(current_active_stream(&slot).is_none());

        let _ = std::fs::remove_dir_all(&run_dir);
    }
}
