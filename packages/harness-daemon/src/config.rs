use std::env;
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct HarnessConfig {
    pub control_plane_url: String,
    pub bind_addr: String,
    pub modules_dir: PathBuf,
    pub device_id: String,
}

impl HarnessConfig {
    pub fn from_args() -> Self {
        let mut control_plane_url = env::var("PEPPER_CONTROL_PLANE")
            .unwrap_or_else(|_| "http://127.0.0.1:4321".to_string());
        let mut bind_addr =
            env::var("PEPPER_HARNESS_BIND").unwrap_or_else(|_| "127.0.0.1:4322".to_string());
        let mut modules_dir = PathBuf::from(
            env::var("PEPPER_MODULES_DIR").unwrap_or_else(|_| "/tmp/pepper-modules".to_string()),
        );
        let device_id = env::var("PEPPER_DEVICE_ID")
            .unwrap_or_else(|_| "dev-living-room-console".to_string());

        let args: Vec<String> = env::args().collect();
        let mut i = 1;
        while i < args.len() {
            match args[i].as_str() {
                "--control-plane" if i + 1 < args.len() => {
                    control_plane_url = args[i + 1].clone();
                    i += 2;
                }
                "--bind" if i + 1 < args.len() => {
                    bind_addr = args[i + 1].clone();
                    i += 2;
                }
                "--modules-dir" if i + 1 < args.len() => {
                    modules_dir = PathBuf::from(&args[i + 1]);
                    i += 2;
                }
                _ => i += 1,
            }
        }

        Self {
            control_plane_url,
            bind_addr,
            modules_dir,
            device_id,
        }
    }
}
