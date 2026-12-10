# Multi-Cloud + Homelab VM Broker & Cloud Save Hydration

PepperAi abstracts compute behind a clean, pluggable `VmProviderAdapter` interface so families, developers, and future managed deployments can mix providers seamlessly.

## 1. Provider Matrix

| Adapter | Guest OS | Use Case | Live API Integration |
| :--- | :--- | :--- | :--- |
| **`GpuAiProvider`** | Linux GPU (`Ubuntu / Custom OCI`) | 3D gaming (Steam/Proton, Minecraft Shaders), Blender, AI art | Real REST client for `https://api.gpu.ai/v1` (`/gpu-types`, `POST /instances`, `GET /instances/{id}`, `DELETE /instances/{id}`) with `auto_terminate_hours` safety cap |
| **`WindowsGpuProvider`** | Windows 11 GPU | Native Windows & anti-cheat games (Fortnite, Roblox Desktop, Game Pass) | Pluggable **TensorDock** / **AWS EC2 G5/G4dn** orchestrator injecting `bootstrap-windows.ps1` (Sunshine + WireGuard + ViGEmBus + Save Sync) |
| **`LinuxCpuProvider`** | Linux CPU (`Container / MicroVM`) | Scratch, VS Code, Safe Chromium, digital art, 2D games | **Fly.io Machines** / **Hetzner Cloud** adapter launching `os/vm-images/linux-cpu-webrtc` (Selkies-GStreamer) |
| **`HomelabProvider`** | Linux or Windows | Zero-cost dev testing & streaming from a parent's home gaming PC / Proxmox / Docker host | Built-in zero-config local sandbox + optional local Sunshine / WebRTC host targeting |

## 2. Cloud Save & App-Layer Hydration

Because rented VMs are ephemeral (and destroyed or suspended when idle to save money), **user state never lives solely on the VM**:
1. Before a VM starts streaming, its bootstrap entrypoint pulls the kid's encrypted save bundle from S3/R2/MinIO (`s3://pepperai-saves/<householdId>/<kidId>/<appId>/`) via `rclone sync` / overlayfs.
2. During play, periodic background delta sync checkpoints saves every 5 minutes.
3. On session end, Guide-button "Save & Sleep", idle timeout, or parental budget/bedtime trigger, the agent flushes saves back to cloud storage *before* suspending or terminating the VM.

## 3. Suspend/Resume & Cost Protection

Windows GPU VMs take 45–90 seconds on a cold boot. PepperAi mitigates this in three ways:
1. **Snapshot / Suspend-Resume**: Where supported by the provider (AWS EC2 Hibernate, TensorDock stop/start, Fly Machines stop/start, Proxmox snapshot), stopped VMs resume warm in 8–18 seconds.
2. **Warm-Up Entertainment**: While any VM is allocating or hydrating saves, Pepper engages the kid with an interactive mini-trivia/riddle game themed to what they are about to play.
3. **Hard Budget & Idle Guardrails**:
   - Every GPU.ai launch sets `auto_terminate_hours` as a cloud-level kill switch.
   - The broker meters live session cost per minute and emits warnings at 80% of the parent's monthly GPU cap.
   - Reaching 100% of the spending cap or idle timeout gracefully flushes saves and suspends the VM automatically.
