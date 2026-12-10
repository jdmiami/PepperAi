use std::process::Command;

#[derive(Debug, Clone)]
pub struct LaunchDecision {
    pub protocol: String,
    pub launched_native: bool,
    pub command_preview: String,
    pub note: String,
}

#[derive(Debug, Clone)]
pub struct ClientDecodeProfile {
    pub codec: &'static str,
    pub fps: u32,
    pub resolution_flag: &'static str,
    pub bitrate_kbps: u32,
}

/// Selects a hardware-safe video decode profile based on local RAM & GPU class.
/// On 4GB / legacy AMD UVD 4.2 APUs (e.g., Lenovo IdeaPad 110-15ACL with A6-7310),
/// hardware VA-API supports H.264 @ 60fps (no hardware HEVC/AV1), so forcing H.264
/// prevents CPU software-decode bottlenecks and keeps latency crisp.
pub fn select_decode_profile(memory_total_mb: u64, external_hdmi_1080p: bool) -> ClientDecodeProfile {
    if memory_total_mb <= 4608 {
        ClientDecodeProfile {
            codec: "h264",
            fps: 60,
            resolution_flag: if external_hdmi_1080p { "--1080" } else { "--720" },
            bitrate_kbps: if external_hdmi_1080p { 20000 } else { 12000 },
        }
    } else {
        ClientDecodeProfile {
            codec: "hevc",
            fps: 120,
            resolution_flag: "--1080",
            bitrate_kbps: 35000,
        }
    }
}

/// Decides how to attach the thin client to the streamed VM session:
/// - `moonlight-wireguard`: invokes `moonlight` with hardware-matched codec/FPS profile
/// - `webrtc-selkies`: rendered natively inside the Cage/Wayland Console Shell WebView
/// - `local-ram`: rendered natively inside the Tier 0 Local RAM Studio
pub fn plan_stream_launch(
    protocol: &str,
    host: &str,
    app_title: &str,
    memory_total_mb: u64,
) -> LaunchDecision {
    let profile = select_decode_profile(memory_total_mb, false);

    match protocol {
        "moonlight-wireguard" => {
            let cmd = format!(
                "moonlight stream {} --fps {} --bitrate {} --codec {} --hwaccel vaapi {} \"{}\"",
                profile.resolution_flag,
                profile.fps,
                profile.bitrate_kbps,
                profile.codec,
                host,
                app_title
            );
            let has_moonlight = Command::new("which")
                .arg("moonlight")
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);

            LaunchDecision {
                protocol: protocol.to_string(),
                launched_native: has_moonlight,
                command_preview: cmd,
                note: if has_moonlight {
                    format!(
                        "Moonlight native binary ready ({} {}fps via VA-API).",
                        profile.codec.to_uppercase(),
                        profile.fps
                    )
                } else {
                    format!(
                        "Moonlight native binary not installed on dev host; planned {} {}fps VA-API profile for embedded preview.",
                        profile.codec.to_uppercase(),
                        profile.fps
                    )
                },
            }
        }
        "webrtc-selkies" => LaunchDecision {
            protocol: protocol.to_string(),
            launched_native: true,
            command_preview: format!(
                "cage-webview --webrtc --codec={} --fps={} {}",
                profile.codec, profile.fps, host
            ),
            note: format!(
                "Streaming via hardware-decoded WebRTC ({} {}fps) inside Pepper Console Shell.",
                profile.codec.to_uppercase(),
                profile.fps
            ),
        },
        _ => LaunchDecision {
            protocol: "local-ram".to_string(),
            launched_native: true,
            command_preview: format!("pepper-local-sandbox --app \"{}\"", app_title),
            note: "Running zero-cost Tier 0 experience directly from thin-client RAM.".to_string(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::{plan_stream_launch, select_decode_profile};

    #[test]
    fn picks_h264_60fps_vaapi_profile_for_4gb_lenovo_80tj() {
        let prof = select_decode_profile(3584, false);
        assert_eq!(prof.codec, "h264");
        assert_eq!(prof.fps, 60);
        assert_eq!(prof.resolution_flag, "--720");

        let plan = plan_stream_launch("moonlight-wireguard", "10.99.0.2", "Minecraft", 3584);
        assert!(plan.command_preview.contains("--codec h264"));
        assert!(plan.command_preview.contains("--hwaccel vaapi"));
    }
}
