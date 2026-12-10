# PepperAi Roadmap

## Phase 1 — Architectural Foundation & Vertical Slice (Shipped in `v0.1.0`)
- [x] Public MIT monorepo + Architecture Master Plan & 4 ADRs
- [x] Stage 0 Netboot (`iPXE <2 MB` + `Pepper Seed` Alpine Wi-Fi stub) & Stage 1 Cage/Wayland kiosk
- [x] Guest VM image recipes (Linux CPU Selkies WebRTC, Linux GPU Vulkan/Sunshine, Windows 11 GPU PowerShell bootstrap)
- [x] Zero-dependency static musl Rust `pepper-harnessd` daemon (online probe, `/proc/cpuinfo` inventory, SHA-256 `tmpfs` RAM hydrator, hardware-aware H.264 VA-API stream profile selector)
- [x] TypeScript Control Plane with Pepper AI Engine (GPU.ai / OpenAI / zero-key Kid-Safe Engine), Age-Tier Safety Guard, Multi-Cloud + Homelab VM Broker, and SSE hydration streams
- [x] 10-Foot Console OS Shell (Gamepad + Voice + Keyboard) + Integrated Parent Companion Dashboard (`/parent`) with 1-tap approvals, playtime/budget caps, and custom kid profile creation
- [x] Reference hardware tuning for **Lenovo IdeaPad 110-15ACL (`80TJ` — AMD A6-7310, 4 GB DDR3L + 1.5 GB zstd `zram`, Radeon R4 UVD 4.2 H.264 VA-API, QCA9377/RTL8821AE Wi-Fi)

## Phase 2 — Real UEFI Bootable OS Images, WireGuard & CI/CD (Shipped in `v0.1.0`)
- [x] Rootless reproducible OS builder (`os/netboot/build-os-images.sh`) producing a real flashable 40 MB UEFI GPT FAT32 USB image (`pepper-seed-80tj-x86_64.img.gz`) + 6.0 MB `stage1-harness.squashfs` + 577 KB static musl `pepper-harnessd`
- [x] Verified pure **OVMF UEFI -> GRUB2 `BOOTX64.EFI` -> Alpine 6.12 -> `zram` -> Online Probe -> SHA-256 Stage 1 SquashFS -> `switch_root` -> Rust `pepper-harnessd` -> Live Control Plane Handshake & HTTP Module Hydration** in QEMU
- [x] Standards-compliant Curve25519 ephemeral per-session WireGuard tunnel generator (`apps/control-plane/src/network/wireguard.ts`)
- [x] GitHub Actions CI (`ci.yml`), automated OS image + QEMU selftest release builder (`build-os-images.yml`), and GHCR cloud VM image publisher (`build-vm-images.yml`)
- [x] 1-click self-hosting & cloud deployment configs (`Dockerfile`, `docker-compose.yml`, `fly.toml`, `render.yaml`)

## Phase 3 — Live Voice Immersion, Signed Secure Boot & Warm GPU Pools (Next)
- [ ] Full graphical Cage/Wayland + embedded Moonlight-qt Stage 1 squashfs bundle with signed UEFI Shim for Secure Boot enabled laptops
- [ ] Real-time bidirectional voice streaming (WebRTC audio + ultra-low-latency TTS/STT) for hands-free "Hey Pepper" conversation
- [ ] Opt-in screen-context aware Pepper Co-Pilot inside the Guide-button overlay for live game/coding hints
- [ ] Warm VM pool scheduler & hibernation snapshots for `<15s` Windows GPU resume + Stripe managed family credits alongside BYOK

## Phase 4 — ARM64 & STEM Classroom Fleet Mode
- [ ] ARM64 Pepper Seed builds (Raspberry Pi 5, Orange Pi, Apple Silicon Linux)
- [ ] Declarative community App/Game Blueprint registry (hydration layers + controller profiles)
- [ ] Classroom / STEM Lab fleet mode (LAN PXE server + teacher dashboard)
