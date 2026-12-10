use std::fs;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct HardwareProbe {
    pub online: bool,
    pub latency_ms: Option<u64>,
    pub interfaces: Vec<String>,
    pub cpu_cores: usize,
    pub cpu_model: String,
    pub memory_total_mb: u64,
    pub boot_mode: String,
}

pub fn probe_host(control_plane_url: &str) -> HardwareProbe {
    let interfaces = list_net_interfaces();
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    let cpu_model = read_cpu_model();
    let memory_total_mb = read_mem_total_mb();
    let boot_mode = detect_boot_mode();
    let (online, latency_ms) = probe_control_plane(control_plane_url);

    HardwareProbe {
        online,
        latency_ms,
        interfaces,
        cpu_cores,
        cpu_model,
        memory_total_mb,
        boot_mode,
    }
}

fn read_cpu_model() -> String {
    if let Ok(content) = fs::read_to_string("/proc/cpuinfo") {
        for line in content.lines() {
            if let Some(rest) = line.strip_prefix("model name") {
                if let Some(val) = rest.split(':').nth(1) {
                    let trimmed = val.trim();
                    if !trimmed.is_empty() {
                        return trimmed.to_string();
                    }
                }
            }
        }
    }
    "x86_64 Thin Client CPU".to_string()
}

fn list_net_interfaces() -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(entries) = fs::read_dir("/sys/class/net") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name != "lo" {
                out.push(name);
            }
        }
    }
    out.sort();
    out
}

fn read_mem_total_mb() -> u64 {
    if let Ok(content) = fs::read_to_string("/proc/meminfo") {
        for line in content.lines() {
            if let Some(rest) = line.strip_prefix("MemTotal:") {
                let kb: u64 = rest
                    .split_whitespace()
                    .next()
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(0);
                return kb / 1024;
            }
        }
    }
    4096
}

fn detect_boot_mode() -> String {
    if let Ok(cmdline) = fs::read_to_string("/proc/cmdline") {
        for token in cmdline.split_whitespace() {
            if let Some(mode) = token.strip_prefix("pepper.mode=") {
                return mode.to_string();
            }
        }
    }
    "kiosk-preview".to_string()
}

pub fn extract_host_port(url: &str) -> Option<String> {
    let trimmed = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .unwrap_or(url);
    let authority = trimmed.split('/').next()?;
    if authority.contains(':') {
        Some(authority.to_string())
    } else if url.starts_with("https://") {
        Some(format!("{}:443", authority))
    } else {
        Some(format!("{}:80", authority))
    }
}

fn probe_control_plane(url: &str) -> (bool, Option<u64>) {
    let Some(target) = extract_host_port(url) else {
        return (false, None);
    };
    let start = Instant::now();
    let Ok(mut addrs) = target.to_socket_addrs() else {
        return (false, None);
    };
    if let Some(addr) = addrs.next() {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(1200)).is_ok() {
            return (true, Some(start.elapsed().as_millis() as u64));
        }
    }
    (false, None)
}

#[cfg(test)]
mod tests {
    use super::extract_host_port;

    #[test]
    fn parses_host_and_port() {
        assert_eq!(
            extract_host_port("http://127.0.0.1:4321/api/v1"),
            Some("127.0.0.1:4321".to_string())
        );
        assert_eq!(
            extract_host_port("https://boot.pepperai.org/manifest"),
            Some("boot.pepperai.org:443".to_string())
        );
    }
}
