# Hybrid Network-Boot & On-Demand RAM Hydration

PepperAi turns any x86_64/ARM PC into a stateless console thin client. Nothing heavy is permanently installed on the computer's hard drive.

## Stage 0: Getting Online (Two Paths)

### Path A — Pure iPXE (`<2 MB`, Wired Ethernet / LAN PXE)
- Lives in [`os/netboot/ipxe/`](file:///home/antigravity/jdmiami/PepperAi/os/netboot/ipxe/).
- Ideal for home Ethernet setups, classrooms, cybercafes, or mini-PCs plugged into a TV router.
- `embed.ipxe` initializes DHCP, checks HTTPS reachability, and chains `pepper.ipxe` from the PepperAi Control Plane / CDN.
- `pepper.ipxe` downloads the signed Stage 1 Linux kernel (`vmlinuz-pepper`) and minimal `initramfs-stage1.img` directly into RAM.

### Path B — Pepper Seed Micro-Kernel (`~40 MB`, Wi-Fi 6/6E/7 + Ethernet)
- Lives in [`os/netboot/pepper-seed/`](file:///home/antigravity/jdmiami/PepperAi/os/netboot/pepper-seed/).
- Solves pure iPXE's lack of modern consumer laptop Wi-Fi drivers.
- Fits on any tiny USB thumb drive or small EFI System Partition (`FAT32`).
- Boots an Alpine-based Linux kernel with `linux-firmware` Wi-Fi + GPU KMS + Bluetooth/USB gamepad drivers.
- On boot, `/init`:
  1. Brings up Ethernet via `udhcpc`, or joins saved/captive Wi-Fi via `wpa_supplicant` (`wifi-setup.sh`).
  2. Polls `GET /api/v1/boot/manifest` until online connectivity is verified.
  3. Downloads the Stage 1 **Pepper AI Harness** (`stage1-harness.squashfs`) directly into `/run/pepper/stage1.squashfs` (`tmpfs` RAM).
  4. Verifies the SHA-256 checksum against the signed manifest.
  5. Mounts `overlayfs` over `tmpfs` and `switch_root`s into Cage (Wayland kiosk) + `pepper-harnessd`.

## Stage 1: Straight-to-Login AI Harness (~65–90 MB in RAM)

Stage 1 intentionally omits heavy game streaming libraries, codecs, voice packs, and local app sandboxes until after login:
- Runs **`pepper-harnessd`** (a `<500 KB` static Rust binary) + **Cage** (single-window Wayland compositor) + **Pepper Console UI**.
- Immediately sends a hardware/network online heartbeat to the Control Plane using the household's paired device token.
- Transitions straight into the **Family Avatar Login Screen**—no desktop, no terminal, no password typing.

## Stage 2: On-Demand Loading-File Transfer

Once the kid logs in and selects an activity (or asks Pepper by voice), the Control Plane returns a **Hydration Plan** listing the exact thin-client modules needed:

| Module ID | Size | Purpose | Loaded When |
| :--- | :--- | :--- | :--- |
| `pepper-voice-pack` | 4.2 MB | Kid-friendly wake-word/VAD + low-latency speech assets | Voice interaction enabled |
| `tier0-local-arcade` | 6.8 MB | Local RAM interactive sandbox (drawing, math rocket, block builder) | Tier 0 local activities |
| `stream-webrtc-selkies` | 11.4 MB | Hardware-accelerated WebRTC + Opus audio + gamepad data channel | Tier 1 Linux CPU VMs or NAT fallback |
| `stream-moonlight-wg` | 18.6 MB | `moonlight-embedded` + `wireguard-go` + SDL2 gamepad/rumble mappings | Tier 2 Linux/Windows GPU gaming VMs |
| `theme-kid-pack` | 2.1 MB | Kid's chosen avatar cosmetics, sound effects, and console theme | Immediately post-login |

`pepper-harnessd` streams each required bundle into `/run/pepper/modules/<module-id>` in `tmpfs`, verifies its SHA-256 digest, reports live percentage progress to the Console UI, and mounts it atomically. When the PC powers off, RAM clears cleanly—leaving zero stale bloat behind.
