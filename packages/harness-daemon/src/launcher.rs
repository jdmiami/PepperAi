use std::process::Command;

#[derive(Debug, Clone)]
pub struct LaunchDecision {
    pub protocol: String,
    pub launched_native: bool,
    pub command_preview: String,
    pub note: String,
}

/// Decides how to attach the thin client to the streamed VM session:
/// - `moonlight-wireguard`: invokes `moonlight` if present in hydrated RAM module, else hands off preview command
/// - `webrtc-selkies`: rendered natively inside the Cage/Wayland Console Shell WebView
/// - `local-ram`: rendered natively inside the Tier 0 Local RAM Studio
pub fn plan_stream_launch(protocol: &str, host: &str, app_title: &str) -> LaunchDecision {
    match protocol {
        "moonlight-wireguard" => {
            let cmd = format!("moonlight stream --1080 --fps 120 {} \"{}\"", host, app_title);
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
                    "Moonlight native binary detected in RAM overlay; ready to attach.".to_string()
                } else {
                    "Moonlight native binary not installed on dev host; falling back to embedded console viewport.".to_string()
                },
            }
        }
        "webrtc-selkies" => LaunchDecision {
            protocol: protocol.to_string(),
            launched_native: true,
            command_preview: format!("cage-webview --webrtc {}", host),
            note: "Streaming directly via hardware-decoded WebRTC inside Pepper Console Shell.".to_string(),
        },
        _ => LaunchDecision {
            protocol: "local-ram".to_string(),
            launched_native: true,
            command_preview: format!("pepper-local-sandbox --app \"{}\"", app_title),
            note: "Running zero-cost Tier 0 experience directly from thin-client RAM.".to_string(),
        },
    }
}
