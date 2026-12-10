# PepperAi

**The first kid-friendly, AI-driven console thin-client OS.**

PepperAi turns any spare laptop, mini-PC, or desktop into a stateless cloud console. Power it on with a tiny network-boot stub, get online, load the lightweight **Pepper AI Harness** directly into RAM straight to a zero-typing kid avatar login, and let Pepper dynamically transfer only the loading files you need while streaming rented **CPU or GPU cloud VMs (Linux & Windows)** on demand.

[![License: MIT](https://img.shields.io/badge/License-MIT-orange.svg)](LICENSE)

---

## Why PepperAi?

- **Boot Barely Enough, Stream Everything Else**: Stage 0 is either a `<2 MB` pure **iPXE** stub (wired Ethernet/PXE) or a `~40 MB` **Pepper Seed** Alpine Linux EFI/USB stub (modern Wi-Fi + Ethernet + kernel `wireguard.ko`/`tun.ko`). Both pull the signed Stage 1 Pepper AI Harness — either **Graphical Wayland Kiosk (`stage1-gui.squashfs`: Cage + Chromium + native `moonlight-qt` + `wg-quick` + 60fps AMD `radeonsi` VA-API H.264 tuned for Lenovo `80TJ`)** or **Headless (`stage1-harness.squashfs`)** — into `tmpfs` RAM + 2 GB zstd `zram` over HTTPS on every boot.
- **Straight-to-Login Console Feel & Custom Household Branding**: Household-paired devices detect they are online and jump immediately to colorful kid avatars + a 4-symbol gamepad PIN (`▲ ● ■ ★`). Personalize the console live in `/parent` -> **Family & Branding** with your household name, custom console title, tagline, mascot name, **5 Theme Presets** (plus custom hex accents), and a full **Kid Profiles Studio** (Create/Edit/Delete, **Bedtime Quiet Hours**, allowed compute tiers, and **★ Pinned Favorites**).
- **Dynamic App, Game & GitHub Repo Installer**: Install curated games & tools (Godot, Krita, SuperTuxKart, RetroArch, VS Code, Prism Minecraft, Steam/Proton, TurboWarp, Excalidraw, Photopea), inspect & clone any **GitHub repository** (auto-detecting Node/Python/Rust/Godot/Docker stacks), or add custom **Steam AppIDs, Flatpak, APT, Winget, and instant free Web/WASM apps** — either from the **App & Repo Store** or by asking Pepper directly! Heavy installs execute inside the rented Cloud VM (`/workspace/apps`, `rclone`-persisted) so the thin client stays stateless in RAM.
- **Bring Your Own AI — ChatGPT Subscription, Google Gemini, OpenAI, Claude, GPU.ai & Local Models**: Switch Pepper’s brain in `/parent` across **ChatGPT Subscription Sign-In (`chatgpt.com` via Mini Browser)**, **Google Gemini (`gemini-2.5-flash`/`pro`)**, **OpenAI API**, **GPU.ai Inference**, **Anthropic Claude**, **Custom OpenAI-Compatible (Ollama / OpenRouter / LM Studio)**, or the zero-key **Built-in Kid-Safe Engine**, with live latency testing and server-side `0600` secret isolation.
- **Built-in Parent-Gated Mini Browser & Password Key Vault**: Open **ChatGPT**, **Google AI Studio (Gemini Keys)**, **OpenAI**, **Anthropic**, **GPU.ai**, **GitHub**, or **your own custom user+password API-key portal URLs** right from PepperAi — complete with a **Smart Key Catcher Bar** (auto-detects `AIza...`, `sk-...`, `sk-ant-...`, `gpu_...`), Secure Auth Window support on both desktop and Cage/Chromium OS, and a built-in **Username & Password Key Vault (`pepper://vault`)** secured with `scrypt` + AES-256-GCM.
- **Live Cloud & Homelab Streaming Providers + Smart 3-Tier Compute Routing**: Configure **GPU.ai** (Linux GPU), **Fly.io** (Linux CPU WebRTC), **Homelab Sunshine** (`$0/hr` **Prefer Homelab PC First** LAN routing), and **Windows 11 GPU** (TensorDock / AWS) directly in `/parent` -> **Cloud & Streaming**, complete with per-provider **Safe Sandbox (`$0`) vs Live Provisioning** toggles, real connection & TCP reachability probes, idle auto-terminate timers, and native `moonlight-qt` + ephemeral WireGuard launch controls:
  - **Tier 0 (Local RAM / Edge — `$0/hr`)**: Pepper AI chat, voice tutoring, stories, drawing, mini-games & installed Web/WASM apps.
  - **Tier 1 (Linux CPU VM — WebRTC)**: Scratch, coding, GitHub repos, safe Chromium, digital art (`Fly.io`, `Hetzner`, `Homelab`).
  - **Tier 2 (Linux & Windows GPU VMs — Native `moonlight-qt` + Kernel WireGuard)**: Minecraft Shaders, Blender, Steam/Proton on **GPU.ai** or **Homelab Sunshine**, plus native Windows gaming (Fortnite, Roblox Desktop, Game Pass) on **TensorDock / AWS EC2 G5 / Homelab**.
- **Built Kid-Safe from Day 1**: Age-tiered profiles (`explorer` 5–8, `builder` 9–12, `teen` 13–17), bedtime quiet-hours lockouts, strict child-safe AI guardrails, install approval gates for kids, interactive Pepper warm-up trivia while VMs wake up, Guide-button (`G`) in-game Pepper overlay, and a mobile-ready **Parent Companion Dashboard** (`/parent`) with 1-tap approvals, playtime limits, and hard cloud GPU spending caps.

---

## Architecture Overview

```mermaid
flowchart LR
    Boot["Stage 0 Netboot\niPXE (<2MB) / Pepper Seed (~40MB Wi-Fi)"] -->|"Online Probe + HTTPS"| Stage1["Stage 1 RAM Harness\nCage Wayland + pepper-harnessd (Rust)"]
    Stage1 -->|"Avatar + 4-Symbol PIN"| Control["PepperAi Control Plane\nAI Router + Safety Guard + VM Broker"]
    Control -->|"Transfer Only Needed Modules"| Modules["Thin-Client RAM Modules\nWebRTC | Moonlight+WG | Local Arcade"]
    Control -->|"Tier 1 Linux CPU"| CPU["Fly.io / Hetzner / Homelab\n(Selkies WebRTC)"]
    Control -->|"Tier 2 Linux GPU"| GPU["GPU.ai (api.gpu.ai/v1)\n(Vulkan + Sunshine/WebRTC)"]
    Control -->|"Tier 2 Windows GPU"| WIN["TensorDock / AWS G5 / Homelab\n(Sunshine + WireGuard)"]
    CPU -.->|"Stream"| Modules
    GPU -.->|"Stream"| Modules
    WIN -.->|"Stream"| Modules
```

Deep dives:
- [Architecture Master Plan](docs/ARCHITECTURE.md)
- [Hybrid Netboot & On-Demand RAM Hydration](docs/BOOT_FLOW.md)
- [Multi-Cloud + Homelab VM Broker](docs/VM_BROKER.md)
- [Kid-Safe AI & Parental Controls](docs/SAFETY_AND_PARENTAL.md)
- [Reference Hardware Guide: Lenovo IdeaPad 110-15ACL (80TJ)](docs/hardware/LENOVO_IDEAPAD_110_80TJ.md)
- [Engineering Roadmap](docs/ROADMAP.md)
- [Architecture Decision Records (ADRs)](docs/adr/)

---

## Repository Structure

```text
PepperAi/
├── docs/                       # Master architecture plan, boot spec, VM broker spec, safety model, ADRs
├── os/
│   ├── netboot/
│   │   ├── ipxe/               # Stage 0 (<2MB) pure iPXE scripts + ISO/EFI Dockerfile builder
│   │   ├── pepper-seed/        # Stage 0 (~40MB) Wi-Fi-capable Alpine Linux initramfs & RAM hydrator
│   │   ├── stage1-harness/     # Stage 1 Cage/Wayland kiosk & squashfs packager
│   │   └── qemu/               # Reproducible QEMU/KVM netboot dev runner
│   └── vm-images/              # Guest VM recipes (Linux CPU WebRTC, Linux GPU Vulkan/Sunshine, Windows GPU PowerShell)
├── packages/
│   ├── shared/                 # TypeScript domain types, kid-safe catalog, module manifests, safety engine
│   └── harness-daemon/         # Zero-dependency static Rust daemon (pepper-harnessd) for Stage 1 RAM OS
├── apps/
│   ├── control-plane/          # Node.js/TS Control Plane, Pepper AI Engine, Multi-Cloud VM Broker & Netboot API
│   └── console-ui/             # 10-foot Gamepad + Voice React Console Shell & Parent Companion Dashboard (/parent)
└── scripts/                    # Developer helper scripts
```

---

## Quick Start (Local MVP)

### Prerequisites
- Node.js 20+ & `pnpm` 9+
- Rust / `cargo` (optional, for building/testing `packages/harness-daemon`)

### 1. Install & Run

```bash
cp .env.example .env
pnpm install
pnpm dev
```

- **Console OS Shell**: `http://localhost:5173` (supports Gamepad API, Arrow/Enter/Esc/`G` Guide key, Push-to-Talk Voice, and Mouse)
- **Parent Companion Dashboard**: `http://localhost:5173/parent` (Demo Parent PIN: `▲ ● ■ ★` / `1-2-3-4`)
- **Control Plane API & Netboot Server**: `http://localhost:4321`

> **Demo Household pre-seeded**: *Rivera Family* — **Maya** (Age 7, Explorer, PIN `▲ ▲ ● ●` / `1-1-2-2`), **Leo** (Age 11, Builder, PIN `● ■ ★ ▲` / `2-3-4-1`), and **Parent Admin** (`▲ ● ■ ★` / `1-2-3-4`). Works completely out of the box with zero cloud keys using the built-in Kid-Safe Engine + Homelab Interactive Sandbox, and lights up live **GPU.ai** / **OpenAI** / **Gemini** / **Anthropic** / **AWS** / **TensorDock** / **Fly.io** integrations as soon as you add keys in `.env` or the Parent Dashboard!

### 2. Run Tests

```bash
# Shared + Control Plane test suites
pnpm test

# Static Rust thin-client harness daemon tests
pnpm test:rust
```

### 3. Build Flashable UEFI USB Images (`pepper-full` All-in-One & `pepper-seed` Netboot) & Verify in QEMU

```bash
# Build flashable UEFI USB images (pepper-full-80tj-x86_64.img.gz with full 292MB GUI OS baked in + pepper-seed netboot stub)
./os/netboot/build-os-images.sh --with-gui

# Boot-test Stage 0 -> Stage 1 online hydration & SHA-256 verification inside QEMU
./os/netboot/qemu/qemu-boot.sh --selftest

# Or build the <2 MB Ethernet-only iPXE EFI/ISO stubs
docker build -f os/netboot/ipxe/Dockerfile.ipxe --output os/netboot/out os/netboot/ipxe
```

### 4. Deploy Control Plane (Free Render / Hugging Face / Home PC + Cloudflare / Fly.io)

```bash
# Self-host Control Plane + Console UI + Netboot Asset Server on port 4321
docker compose up --build

# Or deploy free to Render (render.yaml uses PEPPER_OS_CDN_URL to point Stage 0 to GitHub Releases / Cloudflare R2)
# Or deploy to Fly.io using fly.toml:
fly launch --copy-config
```

Pre-built flashable USB images — **both** **`pepper-full-80tj-x86_64.img.gz`** (all-in-one USB with the entire `292 MB` Graphical Stage 1 OS baked in) and **`pepper-seed-80tj-x86_64.img.gz`** (~40 MB netboot seed) — plus `SHA256SUMS.txt` are published on [GitHub Releases](https://github.com/jdmiami/PepperAi/releases).

---

## License

MIT © PepperAi Contributors
