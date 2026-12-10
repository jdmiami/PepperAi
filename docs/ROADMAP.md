# PepperAi Roadmap

## Phase 1 — Architectural Foundation & Working Vertical Slice (Current MVP)
- [x] Public MIT monorepo + Architecture Master Plan & ADRs
- [x] Stage 0 Netboot scripts (`iPXE <2MB` + `Pepper Seed` Alpine Wi-Fi stub + Stage 1 Cage kiosk packager + QEMU runner)
- [x] Guest VM image recipes (Linux CPU Selkies WebRTC, Linux GPU Vulkan/Sunshine, Windows GPU Sunshine/WireGuard PowerShell bootstrap)
- [x] Zero-dependency Rust `pepper-harnessd` daemon (online probe, hardware inventory, SHA-256 verified `tmpfs` RAM module hydrator, stream launcher)
- [x] TypeScript Control Plane with Pepper AI Engine (GPU.ai / OpenAI / Gemini / Anthropic + zero-key safe fallback), Age-Tier Safety Guard, Multi-Cloud VM Broker (`GPU.ai`, `Windows GPU`, `Linux CPU`, `Homelab`), and SSE hydration streaming
- [x] 10-Foot Console UI (Gamepad + Voice + Keyboard) with Boot -> Avatar/PIN Login -> Pepper Companion -> Live Hydration + Warm-Up Game -> Stream Viewport + Guide Overlay
- [x] Integrated Parent Companion Web Dashboard (`/parent`) with approvals, playtime/budget caps, live VM controls, and activity log

## Phase 2 — Bare-Metal Hardware Lab & Real Streaming Pipelines
- [ ] Automated GitHub Actions CI building signed `pepper-ipxe.iso`, `pepper-seed-x86_64.img`, and `stage1-harness.squashfs` release artifacts
- [ ] Pre-built OCI images pushed to GHCR for `linux-cpu-webrtc` and `linux-gpu-gaming` (ready for 1-click `gpu.ai` launches)
- [ ] Embedded native Moonlight-qt / libmoonlight-common-c bridge + automated Headscale/WireGuard ephemeral peer provisioning
- [ ] End-to-end S3/R2 encrypted cloud save hydration & differential sync checkpoints

## Phase 3 — Production Family Platform & Voice Immersion
- [ ] Real-time bidirectional voice streaming (WebRTC audio + ultra-low-latency TTS/STT) for natural "Hey Pepper" conversation
- [ ] Screen-context aware Pepper Co-Pilot inside the Guide-button overlay (parent opt-in) for live game/coding hints
- [ ] Warm VM pool scheduler & hibernation snapshots for `<15s` Windows GPU resume
- [ ] Multi-region edge netboot CDN + optional managed family credits billing (Stripe) alongside BYOK

## Phase 4 — Hardware Ecosystem & Community Plugins
- [ ] ARM64 Pepper Seed builds (Raspberry Pi 5, Orange Pi, Apple Silicon Linux)
- [ ] Community App/Game Blueprint registry (declarative YAML manifests for hydration layers and controller profiles)
- [ ] Classroom / STEM Lab fleet mode (LAN PXE server + teacher dashboard)
