use crate::mini_browser::find_in_path;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};

pub const WG_CONFIG_FILENAME: &str = "wg-pepper.conf";
const MAX_WG_CONFIG_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WireguardActivationOutcome {
    pub active: bool,
    pub config_path: PathBuf,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WireguardDeactivationOutcome {
    pub deactivated: bool,
    pub removed_config: bool,
    pub note: String,
}

/// Pure-Rust RFC 4648 standard Base64 decoder (zero external crates).
/// Ignores ASCII whitespace (` `, `\t`, `\r`, `\n`) and strictly rejects
/// invalid characters, malformed padding, or invalid lengths.
pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !matches!(b, b' ' | b'\t' | b'\r' | b'\n'))
        .collect();

    if cleaned.is_empty() {
        return Err("Base64 input is empty".to_string());
    }
    if cleaned.len() % 4 != 0 {
        return Err("Invalid base64 length (must be a multiple of 4)".to_string());
    }

    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    let total_chunks = cleaned.len() / 4;

    for (chunk_idx, chunk) in cleaned.chunks_exact(4).enumerate() {
        let is_last = chunk_idx + 1 == total_chunks;
        let a = b64_value(chunk[0])
            .ok_or_else(|| format!("Invalid base64 character at byte {}", chunk_idx * 4))?;
        let b = b64_value(chunk[1])
            .ok_or_else(|| format!("Invalid base64 character at byte {}", chunk_idx * 4 + 1))?;

        let c_pad = chunk[2] == b'=';
        let d_pad = chunk[3] == b'=';

        if (c_pad || d_pad) && !is_last {
            return Err("Invalid base64 padding before final quantum".to_string());
        }

        if c_pad {
            if !d_pad {
                return Err("Invalid base64 padding (expected '==')".to_string());
            }
            if (b & 0x0f) != 0 {
                return Err("Non-zero canonical padding bits in base64 input".to_string());
            }
            out.push((a << 2) | (b >> 4));
        } else if d_pad {
            let c = b64_value(chunk[2])
                .ok_or_else(|| format!("Invalid base64 character at byte {}", chunk_idx * 4 + 2))?;
            if (c & 0x03) != 0 {
                return Err("Non-zero canonical padding bits in base64 input".to_string());
            }
            out.push((a << 2) | (b >> 4));
            out.push(((b & 0x0f) << 4) | (c >> 2));
        } else {
            let c = b64_value(chunk[2])
                .ok_or_else(|| format!("Invalid base64 character at byte {}", chunk_idx * 4 + 2))?;
            let d = b64_value(chunk[3])
                .ok_or_else(|| format!("Invalid base64 character at byte {}", chunk_idx * 4 + 3))?;
            out.push((a << 2) | (b >> 4));
            out.push(((b & 0x0f) << 4) | (c >> 2));
            out.push(((c & 0x03) << 6) | d);
        }
    }

    Ok(out)
}

fn b64_value(byte: u8) -> Option<u8> {
    match byte {
        b'A'..=b'Z' => Some(byte - b'A'),
        b'a'..=b'z' => Some(byte - b'a' + 26),
        b'0'..=b'9' => Some(byte - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

/// Strictly validates a WireGuard configuration file before writing it to disk.
/// Verifies `[Interface]` (`PrivateKey`), `[Peer]` (`PublicKey`, `Endpoint`),
/// enforces a safe directive allowlist (blocking `PreUp`/`PostUp`/`PreDown`/`PostDown`
/// command hooks), and rejects all control characters and shell metacharacters.
pub fn validate_wireguard_config(config: &str) -> Result<(), String> {
    if config.trim().is_empty() {
        return Err("WireGuard config is empty".to_string());
    }
    if config.len() > MAX_WG_CONFIG_BYTES {
        return Err("WireGuard config exceeds maximum allowed size".to_string());
    }

    for ch in config.chars() {
        if ch.is_control() && !matches!(ch, '\n' | '\r' | '\t') {
            return Err("WireGuard config contains disallowed control character".to_string());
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
                | '!'
                | '*'
                | '?'
                | '~'
        ) {
            return Err(format!(
                "WireGuard config contains disallowed shell metacharacter '{}'",
                ch
            ));
        }
    }

    #[derive(Copy, Clone, PartialEq, Eq)]
    enum Section {
        None,
        Interface,
        Peer,
    }

    let mut section = Section::None;
    let mut has_interface = false;
    let mut has_private_key = false;
    let mut has_peer = false;
    let mut has_public_key = false;
    let mut has_endpoint = false;

    for (idx, raw_line) in config.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }

        if line.starts_with('[') && line.ends_with(']') {
            match line {
                "[Interface]" => {
                    section = Section::Interface;
                    has_interface = true;
                }
                "[Peer]" => {
                    section = Section::Peer;
                    has_peer = true;
                }
                other => {
                    return Err(format!(
                        "Unsupported WireGuard section '{}' on line {}",
                        other, line_no
                    ));
                }
            }
            continue;
        }

        let Some((raw_key, raw_val)) = line.split_once('=') else {
            return Err(format!(
                "Malformed WireGuard config entry on line {} (expected Key = Value)",
                line_no
            ));
        };
        let key = raw_key.trim();
        let val = raw_val.trim();
        if key.is_empty() || val.is_empty() {
            return Err(format!(
                "Empty WireGuard config key or value on line {}",
                line_no
            ));
        }

        let key_lower = key.to_ascii_lowercase();
        if matches!(
            key_lower.as_str(),
            "preup" | "postup" | "predown" | "postdown" | "saveconfig"
        ) {
            return Err(format!(
                "Disallowed WireGuard hook/directive '{}' on line {}",
                key, line_no
            ));
        }

        match section {
            Section::None => {
                return Err(format!(
                    "WireGuard directive '{}' appears outside [Interface] or [Peer] on line {}",
                    key, line_no
                ));
            }
            Section::Interface => match key_lower.as_str() {
                "privatekey" => {
                    validate_wg_key("PrivateKey", val)?;
                    has_private_key = true;
                }
                "address" | "dns" | "mtu" | "listenport" | "table" | "fwmark" => {}
                _ => {
                    return Err(format!(
                        "Unsupported [Interface] directive '{}' on line {}",
                        key, line_no
                    ));
                }
            },
            Section::Peer => match key_lower.as_str() {
                "publickey" => {
                    validate_wg_key("PublicKey", val)?;
                    has_public_key = true;
                }
                "presharedkey" => {
                    validate_wg_key("PresharedKey", val)?;
                }
                "endpoint" => {
                    validate_wg_endpoint(val)?;
                    has_endpoint = true;
                }
                "allowedips" | "persistentkeepalive" => {}
                _ => {
                    return Err(format!(
                        "Unsupported [Peer] directive '{}' on line {}",
                        key, line_no
                    ));
                }
            },
        }
    }

    if !has_interface {
        return Err("WireGuard config missing required [Interface] section".to_string());
    }
    if !has_private_key {
        return Err("WireGuard config missing required PrivateKey in [Interface]".to_string());
    }
    if !has_peer {
        return Err("WireGuard config missing required [Peer] section".to_string());
    }
    if !has_public_key {
        return Err("WireGuard config missing required PublicKey in [Peer]".to_string());
    }
    if !has_endpoint {
        return Err("WireGuard config missing required Endpoint in [Peer]".to_string());
    }

    Ok(())
}

fn validate_wg_key(label: &str, val: &str) -> Result<(), String> {
    if val.len() != 44 {
        return Err(format!(
            "WireGuard {} must be a 44-character base64 Curve25519 key",
            label
        ));
    }
    let decoded = decode_base64(val)
        .map_err(|e| format!("WireGuard {} is not valid base64: {}", label, e))?;
    if decoded.len() != 32 {
        return Err(format!("WireGuard {} must decode to 32 bytes", label));
    }
    Ok(())
}

fn validate_wg_endpoint(val: &str) -> Result<(), String> {
    let (host, port_str) = if let Some(rest) = val.strip_prefix('[') {
        let Some((ipv6_host, after)) = rest.split_once("]:") else {
            return Err("WireGuard Endpoint IPv6 address must use [addr]:port syntax".to_string());
        };
        if ipv6_host.parse::<Ipv6Addr>().is_err() {
            return Err("WireGuard Endpoint contains invalid IPv6 address".to_string());
        }
        (ipv6_host, after)
    } else {
        let Some((h, p)) = val.rsplit_once(':') else {
            return Err("WireGuard Endpoint must be in host:port format".to_string());
        };
        if h.is_empty() || h.starts_with('-') || h.starts_with('.') || h.ends_with('.') {
            return Err("WireGuard Endpoint host is invalid".to_string());
        }
        if h.parse::<Ipv4Addr>().is_err()
            && !h
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        {
            return Err("WireGuard Endpoint host contains invalid characters".to_string());
        }
        (h, p)
    };

    if host.is_empty() {
        return Err("WireGuard Endpoint host is empty".to_string());
    }
    let port: u16 = port_str
        .parse()
        .map_err(|_| "WireGuard Endpoint port must be a valid 1-65535 integer".to_string())?;
    if port == 0 {
        return Err("WireGuard Endpoint port must be non-zero".to_string());
    }
    Ok(())
}

pub fn wireguard_available() -> bool {
    find_in_path("wg-quick").is_some()
}

pub fn default_run_dir() -> PathBuf {
    if let Ok(custom) = env::var("PEPPER_RUN_DIR") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    let preferred = PathBuf::from("/run/pepper");
    if preferred.is_dir() || fs::create_dir_all(&preferred).is_ok() {
        return preferred;
    }
    PathBuf::from("/tmp/pepper-run")
}

fn has_net_admin_privilege() -> bool {
    if let Ok(status) = fs::read_to_string("/proc/self/status") {
        for line in status.lines() {
            if let Some(rest) = line.strip_prefix("Uid:") {
                if rest.split_whitespace().nth(1) == Some("0") {
                    return true;
                }
            }
            if let Some(rest) = line.strip_prefix("CapEff:") {
                if let Some(hex_str) = rest.split_whitespace().next() {
                    if let Ok(caps) = u64::from_str_radix(hex_str, 16) {
                        // CAP_NET_ADMIN is bit 12
                        if (caps & (1u64 << 12)) != 0 {
                            return true;
                        }
                    }
                }
            }
        }
    }
    false
}

fn write_secret_config_file(path: &Path, content: &str) -> Result<(), String> {
    let mut opts = OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        opts.mode(0o600);
    }
    let mut file = opts
        .open(path)
        .map_err(|e| format!("Failed to open {} for writing: {}", path.display(), e))?;
    #[cfg(unix)]
    {
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .map_err(|e| format!("Failed to set 0600 permissions on {}: {}", path.display(), e))?;
    }
    file.write_all(content.as_bytes())
        .map_err(|e| format!("Failed to write {}: {}", path.display(), e))?;
    file.write_all(b"\n")
        .map_err(|e| format!("Failed to flush newline to {}: {}", path.display(), e))?;
    Ok(())
}

/// Decodes and validates `wg_config_b64`, writes `<run_dir>/wg-pepper.conf` with `0o600`
/// permissions, and invokes `wg-quick up <path>` via argv-only `Command::new` (no shell).
/// Gracefully returns structured inactive status when `wg-quick` or root/CAP_NET_ADMIN
/// is unavailable (e.g., on an unprivileged dev laptop).
pub fn activate_tunnel(
    wg_config_b64: &str,
    run_dir: &Path,
) -> Result<WireguardActivationOutcome, String> {
    let decoded = decode_base64(wg_config_b64)?;
    let config_text = String::from_utf8(decoded)
        .map_err(|_| "WireGuard config base64 payload is not valid UTF-8".to_string())?;
    validate_wireguard_config(&config_text)?;

    fs::create_dir_all(run_dir)
        .map_err(|e| format!("Failed to create WireGuard run dir {}: {}", run_dir.display(), e))?;
    let config_path = run_dir.join(WG_CONFIG_FILENAME);
    write_secret_config_file(&config_path, config_text.trim_end())?;

    let Some(wg_quick_bin) = find_in_path("wg-quick") else {
        return Ok(WireguardActivationOutcome {
            active: false,
            config_path,
            note: "wg-quick binary not installed on host; validated 0600 WireGuard config written without activating tunnel.".to_string(),
        });
    };

    if !has_net_admin_privilege() {
        return Ok(WireguardActivationOutcome {
            active: false,
            config_path,
            note: "Host lacks root/CAP_NET_ADMIN privileges for wg-quick; validated 0600 WireGuard config prepared in preview mode.".to_string(),
        });
    }

    // Tear down any stale interface from a previous interrupted session before bringing up
    let _ = Command::new(&wg_quick_bin)
        .arg("down")
        .arg(&config_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    match Command::new(&wg_quick_bin)
        .arg("up")
        .arg(&config_path)
        .stdin(Stdio::null())
        .output()
    {
        Ok(out) if out.status.success() => Ok(WireguardActivationOutcome {
            active: true,
            config_path,
            note: "WireGuard tunnel activated via wg-quick up.".to_string(),
        }),
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            Ok(WireguardActivationOutcome {
                active: false,
                config_path,
                note: if stderr.is_empty() {
                    format!(
                        "wg-quick up exited with status {}; continuing without kernel tunnel.",
                        out.status
                    )
                } else {
                    format!("wg-quick up did not activate tunnel ({}).", stderr)
                },
            })
        }
        Err(err) => Ok(WireguardActivationOutcome {
            active: false,
            config_path,
            note: format!("Failed to invoke wg-quick ({}); tunnel inactive.", err),
        }),
    }
}

/// Runs `wg-quick down <run_dir>/wg-pepper.conf` (argv-only, no shell) when available
/// and removes the ephemeral configuration file cleanly.
pub fn deactivate_tunnel(run_dir: &Path) -> WireguardDeactivationOutcome {
    let config_path = run_dir.join(WG_CONFIG_FILENAME);
    let existed = config_path.exists();
    let mut deactivated = false;

    if existed {
        if let Some(wg_quick_bin) = find_in_path("wg-quick") {
            if has_net_admin_privilege() {
                if let Ok(out) = Command::new(&wg_quick_bin)
                    .arg("down")
                    .arg(&config_path)
                    .stdin(Stdio::null())
                    .output()
                {
                    deactivated = out.status.success();
                }
            }
        }
    }

    let removed_config = if existed {
        fs::remove_file(&config_path).is_ok()
    } else {
        false
    };

    let note = if deactivated && removed_config {
        "WireGuard tunnel brought down and ephemeral config removed.".to_string()
    } else if removed_config {
        "Removed ephemeral WireGuard config file (no active kernel tunnel was running).".to_string()
    } else {
        "No ephemeral WireGuard tunnel config present.".to_string()
    };

    WireguardDeactivationOutcome {
        deactivated,
        removed_config,
        note,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        activate_tunnel, deactivate_tunnel, decode_base64, validate_wireguard_config,
        WG_CONFIG_FILENAME,
    };
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[cfg(unix)]
    use std::os::unix::fs::PermissionsExt;

    fn encode_base64_for_test(input: &[u8]) -> String {
        const TABLE: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for chunk in input.chunks(3) {
            let b0 = chunk[0] as u32;
            let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
            let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
            let triple = (b0 << 16) | (b1 << 8) | b2;
            out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
            out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
            if chunk.len() > 1 {
                out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
            } else {
                out.push('=');
            }
            if chunk.len() > 2 {
                out.push(TABLE[(triple & 0x3f) as usize] as char);
            } else {
                out.push('=');
            }
        }
        out
    }

    fn sample_valid_wg_config() -> String {
        // 32-byte keys encoded as RFC 4648 base64 (44 chars)
        let priv_key = encode_base64_for_test(&[0x11u8; 32]);
        let pub_key = encode_base64_for_test(&[0x22u8; 32]);
        format!(
            "[Interface]\nPrivateKey = {}\nAddress = 10.99.42.1/30\n\n[Peer]\nPublicKey = {}\nEndpoint = relay.pepperai.local:51820\nAllowedIPs = 10.99.42.2/32\nPersistentKeepalive = 15\n",
            priv_key, pub_key
        )
    }

    #[test]
    fn decodes_rfc4648_base64_vectors() {
        assert_eq!(decode_base64("Zg==").unwrap(), b"f");
        assert_eq!(decode_base64("Zm8=").unwrap(), b"fo");
        assert_eq!(decode_base64("Zm9v").unwrap(), b"foo");
        assert_eq!(decode_base64("Zm9vYg==").unwrap(), b"foob");
        assert_eq!(decode_base64("Zm9vYmE=").unwrap(), b"fooba");
        assert_eq!(decode_base64("Zm9vYmFy").unwrap(), b"foobar");
        // Ignores ASCII line breaks/spaces
        assert_eq!(decode_base64("Zm9v\n YmFy\r\n").unwrap(), b"foobar");

        assert!(decode_base64("").is_err());
        assert!(decode_base64("abc").is_err());
        assert!(decode_base64("Zm9=").is_err()); // non-zero padding bits
        assert!(decode_base64("Zm==Zm9v").is_err()); // mid-stream padding
        assert!(decode_base64("Zm9!").is_err()); // invalid char
    }

    #[test]
    fn validates_good_wireguard_config_and_rejects_injections() {
        let good = sample_valid_wg_config();
        assert!(validate_wireguard_config(&good).is_ok());

        // IPv6 endpoint works too
        let good_v6 = good.replace("relay.pepperai.local:51820", "[2001:db8::1]:51820");
        assert!(validate_wireguard_config(&good_v6).is_ok());

        // Shell metacharacters rejected
        let shell_semi = format!("{}\n# comment; rm -rf /\n", good);
        assert!(validate_wireguard_config(&shell_semi).is_err());

        let shell_sub = good.replace("10.99.42.2/32", "$(whoami)");
        assert!(validate_wireguard_config(&shell_sub).is_err());

        let shell_pipe = good.replace("relay.pepperai.local:51820", "1.2.3.4:51820|id");
        assert!(validate_wireguard_config(&shell_pipe).is_err());

        let shell_backtick = good.replace("15", "`id`");
        assert!(validate_wireguard_config(&shell_backtick).is_err());

        // PostUp / PreUp command execution hooks rejected even without metacharacters
        let hook_cfg = good.replace(
            "Address = 10.99.42.1/30",
            "Address = 10.99.42.1/30\nPostUp = /bin/sh",
        );
        assert!(validate_wireguard_config(&hook_cfg).is_err());

        // Control character rejected
        let nul_cfg = format!("{}\0", good);
        assert!(validate_wireguard_config(&nul_cfg).is_err());

        // Missing required fields rejected
        let missing_endpoint = good.replace("Endpoint = relay.pepperai.local:51820", "");
        assert!(validate_wireguard_config(&missing_endpoint).is_err());

        let missing_peer = "[Interface]\nPrivateKey = ERERERERERERERERERERERERERERERERERERERERERE=\n";
        assert!(validate_wireguard_config(missing_peer).is_err());
    }

    #[test]
    fn activate_writes_0600_config_and_deactivate_cleans_up() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let run_dir = std::env::temp_dir().join(format!("pepperai-wg-test-{}", nanos));
        let cfg = sample_valid_wg_config();
        let b64 = encode_base64_for_test(cfg.as_bytes());

        let outcome = activate_tunnel(&b64, &run_dir).expect("valid wg config should succeed");
        let expected_path = run_dir.join(WG_CONFIG_FILENAME);
        assert_eq!(outcome.config_path, expected_path);
        assert!(expected_path.exists());

        #[cfg(unix)]
        {
            let mode = fs::metadata(&expected_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        let down = deactivate_tunnel(&run_dir);
        assert!(down.removed_config);
        assert!(!expected_path.exists());

        let _ = fs::remove_dir_all(&run_dir);
    }
}
