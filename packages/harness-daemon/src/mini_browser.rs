use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::{Command, Stdio};

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MiniBrowserOutcome {
    pub launched: bool,
    pub url: String,
    pub mode: &'static str,
    pub note: String,
}

/// Validates a URL for the thin-client Mini Browser popup launcher.
/// Only `https://` and `http://` URLs with a valid host and without control characters
/// or shell metacharacters are accepted.
pub fn validate_mini_browser_url(raw: &str) -> Result<String, String> {
    let url = raw.trim();
    if url.is_empty() {
        return Err("URL is required".to_string());
    }
    if url.len() > 2048 {
        return Err("URL exceeds maximum allowed length (2048)".to_string());
    }

    let rest = if let Some(r) = url.strip_prefix("https://") {
        r
    } else if let Some(r) = url.strip_prefix("http://") {
        r
    } else {
        return Err("URL must start with https:// or http://".to_string());
    };

    if url.contains("&&") || url.contains("||") {
        return Err("URL contains disallowed shell operator".to_string());
    }

    let mut in_query = false;
    for ch in url.chars() {
        if ch.is_control() || ch.is_whitespace() {
            return Err("URL must not contain whitespace or control characters".to_string());
        }
        if ch == '?' {
            in_query = true;
            continue;
        }
        if matches!(
            ch,
            ';' | '|'
                | '`'
                | '$'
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
        ) {
            return Err(format!("URL contains disallowed character '{}'", ch));
        }
        if ch == '&' && !in_query {
            return Err("URL contains disallowed '&' outside query string".to_string());
        }
    }

    let authority = rest.split(&['/', '?', '#'][..]).next().unwrap_or("");
    if authority.is_empty() {
        return Err("URL must include a hostname".to_string());
    }
    if authority.starts_with('-') || authority.starts_with('.') {
        return Err("URL hostname has invalid leading character".to_string());
    }

    // Validate host[:port] characters strictly (rejects userinfo '@' spoofing)
    let mut parts = authority.split(':');
    let host = parts.next().unwrap_or("");
    if host.is_empty()
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err("URL hostname contains invalid characters".to_string());
    }
    if let Some(port) = parts.next() {
        if port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) {
            return Err("URL port must be numeric".to_string());
        }
        if parts.next().is_some() {
            return Err("URL authority has unexpected extra ':'".to_string());
        }
    }

    Ok(url.to_string())
}

pub fn find_in_path(binary: &str) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    for dir in env::split_paths(&path_var) {
        let candidate = dir.join(binary);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

fn is_executable_file(path: &PathBuf) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

pub fn find_chromium_binary() -> Option<PathBuf> {
    find_in_path("chromium").or_else(|| find_in_path("chromium-browser"))
}

pub fn gui_kiosk_available() -> bool {
    find_in_path("cage").is_some() && find_chromium_binary().is_some()
}

pub fn resolve_stage1_profile(
    env_profile: Option<&str>,
    marker_profile: Option<&str>,
    gui_available: bool,
) -> &'static str {
    if let Some(env_val) = env_profile {
        if env_val.eq_ignore_ascii_case("headless") {
            return "headless";
        }
    }
    if let Some(marker) = marker_profile {
        let trimmed = marker.trim();
        if trimmed.eq_ignore_ascii_case("gui") {
            return "gui";
        }
        if trimmed.eq_ignore_ascii_case("headless") {
            return "headless";
        }
    }
    if gui_available {
        "gui"
    } else {
        "headless"
    }
}

pub fn detect_stage1_profile(gui_available: bool) -> &'static str {
    let env_profile = env::var("PEPPER_STAGE1_PROFILE").ok();
    let marker_profile = fs::read_to_string("/etc/pepper-stage1-profile").ok();
    resolve_stage1_profile(
        env_profile.as_deref(),
        marker_profile.as_deref(),
        gui_available,
    )
}

fn is_running_as_root() -> bool {
    if let Ok(status) = fs::read_to_string("/proc/self/status") {
        for line in status.lines() {
            if let Some(rest) = line.strip_prefix("Uid:") {
                if let Some(euid) = rest.split_whitespace().nth(1) {
                    return euid == "0";
                }
            }
        }
    }
    false
}

pub fn build_chromium_popup_args(valid_url: &str, running_as_root: bool) -> Vec<String> {
    let profile_dir = env::var("PEPPER_BROWSER_PROFILE")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty() && v.starts_with('/'))
        .unwrap_or_else(|| "/tmp/pepper-browser-profile".to_string());
    let mut args = vec![
        format!("--app={}", valid_url),
        format!("--user-data-dir={}", profile_dir),
        "--window-size=980,720".to_string(),
        "--ozone-platform=wayland".to_string(),
        "--no-first-run".to_string(),
        "--disable-dev-shm-usage".to_string(),
    ];
    if running_as_root {
        args.push("--no-sandbox".to_string());
    }
    args
}

pub fn open_mini_browser_with_env(
    raw_url: &str,
    chromium_bin: Option<PathBuf>,
    wayland_display: Option<&str>,
) -> Result<MiniBrowserOutcome, String> {
    let valid_url = validate_mini_browser_url(raw_url)?;
    let display = wayland_display.map(str::trim).filter(|s| !s.is_empty());

    let (Some(bin), Some(display_name)) = (chromium_bin, display) else {
        return Ok(MiniBrowserOutcome {
            launched: false,
            url: valid_url,
            mode: "browser-fallback",
            note: "Wayland Chromium kiosk not active on this host; open URL in browser popup window."
                .to_string(),
        });
    };

    let args = build_chromium_popup_args(&valid_url, is_running_as_root());
    match Command::new(&bin)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(_child) => Ok(MiniBrowserOutcome {
            launched: true,
            url: valid_url,
            mode: "chromium-kiosk-popup",
            note: format!(
                "Launched Chromium kiosk popup window on Wayland display {}.",
                display_name
            ),
        }),
        Err(err) => Ok(MiniBrowserOutcome {
            launched: false,
            url: valid_url,
            mode: "browser-fallback",
            note: format!(
                "Failed to spawn Chromium popup ({}); falling back to browser window.",
                err
            ),
        }),
    }
}

pub fn open_mini_browser(raw_url: &str) -> Result<MiniBrowserOutcome, String> {
    let wayland_display = env::var("WAYLAND_DISPLAY").ok();
    open_mini_browser_with_env(raw_url, find_chromium_binary(), wayland_display.as_deref())
}

#[cfg(test)]
mod tests {
    use super::{
        build_chromium_popup_args, open_mini_browser_with_env, resolve_stage1_profile,
        validate_mini_browser_url,
    };
    use std::path::PathBuf;

    #[test]
    fn accepts_valid_http_and_https_urls() {
        assert_eq!(
            validate_mini_browser_url("https://chatgpt.com").unwrap(),
            "https://chatgpt.com"
        );
        assert_eq!(
            validate_mini_browser_url("https://aistudio.google.com/apikey").unwrap(),
            "https://aistudio.google.com/apikey"
        );
        assert_eq!(
            validate_mini_browser_url(
                "https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&scope=openid"
            )
            .unwrap(),
            "https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&scope=openid"
        );
        assert_eq!(
            validate_mini_browser_url("http://127.0.0.1:4321/login").unwrap(),
            "http://127.0.0.1:4321/login"
        );
    }

    #[test]
    fn rejects_unsafe_schemes_and_shell_metacharacters() {
        let bad_urls = [
            "",
            "   ",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "ftp://example.com/file",
            "https://",
            "https://-flag.example.com",
            "https://chatgpt.com;whoami",
            "https://chatgpt.com|cat /etc/passwd",
            "https://chatgpt.com`id`",
            "https://chatgpt.com$(id)",
            "https://chatgpt.com&id",
            "https://chatgpt.com/?a=1&&id",
            "https://chatgpt.com --gpu-launcher=sh",
            "https://chatgpt.com\nwhoami",
            "https://chatgpt.com'foo",
            "https://chatgpt.com\"foo",
            "https://chatgpt.com>out",
            "https://chatgpt.com<in",
            "https://chatgpt.com@evil.com",
        ];

        for bad in bad_urls {
            assert!(
                validate_mini_browser_url(bad).is_err(),
                "expected URL to be rejected: {}",
                bad
            );
        }
    }

    #[test]
    fn falls_back_safely_when_chromium_or_wayland_unavailable() {
        let res_no_bin =
            open_mini_browser_with_env("https://chatgpt.com", None, Some("wayland-0"))
                .expect("valid url should not error");
        assert!(!res_no_bin.launched);
        assert_eq!(res_no_bin.mode, "browser-fallback");
        assert_eq!(res_no_bin.url, "https://chatgpt.com");

        let res_no_wayland = open_mini_browser_with_env(
            "https://aistudio.google.com/apikey",
            Some(PathBuf::from("/usr/bin/chromium")),
            None,
        )
        .expect("valid url should not error");
        assert!(!res_no_wayland.launched);
        assert_eq!(res_no_wayland.mode, "browser-fallback");

        let res_bad_url =
            open_mini_browser_with_env("javascript:alert(1)", None, Some("wayland-0"));
        assert!(res_bad_url.is_err());
    }

    #[test]
    fn builds_exact_chromium_argv_without_shell() {
        let args = build_chromium_popup_args("https://chatgpt.com", false);
        assert_eq!(args[0], "--app=https://chatgpt.com");
        assert_eq!(args[1], "--user-data-dir=/tmp/pepper-browser-profile");
        assert_eq!(args[2], "--window-size=980,720");
        assert!(!args.contains(&"--no-sandbox".to_string()));

        let root_args = build_chromium_popup_args("https://chatgpt.com", true);
        assert!(root_args.contains(&"--no-sandbox".to_string()));
    }

    #[test]
    fn resolves_stage1_profile_accurately() {
        assert_eq!(resolve_stage1_profile(None, Some("gui\n"), true), "gui");
        assert_eq!(
            resolve_stage1_profile(None, Some("headless\n"), false),
            "headless"
        );
        assert_eq!(
            resolve_stage1_profile(Some("headless"), Some("gui"), true),
            "headless"
        );
        assert_eq!(resolve_stage1_profile(None, None, true), "gui");
        assert_eq!(resolve_stage1_profile(None, None, false), "headless");
    }
}
