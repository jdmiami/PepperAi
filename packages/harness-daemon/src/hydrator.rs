use crate::sha256::sha256_hex;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct HydratedModule {
    pub id: String,
    pub sha256: String,
    pub mount_path: PathBuf,
    pub bytes: usize,
    pub verified: bool,
}

pub struct ModuleHydrator {
    modules_dir: PathBuf,
    loaded: HashMap<String, HydratedModule>,
}

impl ModuleHydrator {
    pub fn new(modules_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&modules_dir);
        Self {
            modules_dir,
            loaded: HashMap::new(),
        }
    }

    pub fn list(&self) -> Vec<HydratedModule> {
        let mut items: Vec<HydratedModule> = self.loaded.values().cloned().collect();
        items.sort_by(|a, b| a.id.cmp(&b.id));
        items
    }

    /// Hydrates a loading-file payload directly into tmpfs/RAM directory,
    /// verifies its cryptographic SHA-256 digest when provided, and registers it.
    pub fn hydrate_bytes(
        &mut self,
        module_id: &str,
        payload: &[u8],
        expected_sha256: Option<&str>,
    ) -> Result<HydratedModule, String> {
        let actual = sha256_hex(payload);
        if let Some(expected) = expected_sha256 {
            if !expected.is_empty() && actual != expected {
                return Err(format!(
                    "SHA-256 mismatch for {}: expected {}, got {}",
                    module_id, expected, actual
                ));
            }
        }

        let target_dir = self.modules_dir.join(module_id);
        fs::create_dir_all(&target_dir)
            .map_err(|e| format!("failed to create module dir: {}", e))?;
        let bundle_path = target_dir.join("module.bin");
        fs::write(&bundle_path, payload).map_err(|e| format!("failed to write bundle: {}", e))?;

        let record = HydratedModule {
            id: module_id.to_string(),
            sha256: actual,
            mount_path: target_dir,
            bytes: payload.len(),
            verified: true,
        };
        self.loaded.insert(module_id.to_string(), record.clone());
        Ok(record)
    }
}

#[cfg(test)]
mod tests {
    use super::ModuleHydrator;
    use crate::sha256::sha256_hex;
    use std::env;

    #[test]
    fn hydrates_and_verifies_module_bytes() {
        let dir = env::temp_dir().join("pepperai-test-hydrate");
        let mut hydrator = ModuleHydrator::new(dir.clone());
        let data = b"pepperai-moonlight-wireguard-bundle";
        let digest = sha256_hex(data);

        let ok = hydrator
            .hydrate_bytes("stream-moonlight-wg", data, Some(&digest))
            .expect("should hydrate with valid digest");
        assert!(ok.verified);
        assert_eq!(ok.bytes, data.len());
        assert_eq!(hydrator.list().len(), 1);

        let err = hydrator.hydrate_bytes("tampered", data, Some("0000"));
        assert!(err.is_err());

        let _ = std::fs::remove_dir_all(dir);
    }
}
