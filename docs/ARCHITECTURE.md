# PepperAi Architecture Master Plan

> **Turn any computer into a kid-friendly, AI-driven cloud gaming and creation console.**
> Boot barely enough to get online -> load the Pepper AI Harness into RAM -> straight to login -> transfer only the loading files needed and stream rented CPU or GPU cloud VMs on demand.

---

## 1. Design Vision & Architectural Decisions

PepperAi is built around eight locked architectural pillars:

| Pillar | Decision | Why It Matters |
| :--- | :--- | :--- |
| **1. Thin-Client Form Factor** | **Hybrid Bare-Metal Netboot** (`<2 MB` iPXE for Ethernet/PXE + `~40 MB` Pepper Seed Alpine EFI/USB stub for modern Wi-Fi) | Any old laptop, desktop, or mini-PC boots fresh into RAM from the internet without installing Windows, macOS, or a bloated local OS. |
| **2. Boot-to-Online Pipeline** | **Stage 0 -> Online Probe -> Stage 1 AI Harness in `tmpfs` RAM** | Stage 0 brings up Ethernet or Wi-Fi, verifies internet connectivity, pulls the signed Stage 1 Pepper AI Harness over HTTPS into RAM, and launches straight into the console login. |
| **3. On-Demand File Transfer** | **Smart 3-Tier Compute & Dynamic RAM Hydration** | After login, Pepper transfers *only* the thin-client modules/themes needed into local RAM and routes workloads to Tier 0 (Local/Edge), Tier 1 (Linux CPU VM), or Tier 2 (Linux/Windows GPU VM). |
| **4. Rented VM Guest OS** | **Hybrid Day-1 (Linux + Windows GPU VMs)** | Fast-booting Linux VMs keep learning, creative, and Proton gaming ultra-cheap; Windows GPU VMs unlock native Windows & anti-cheat games (Fortnite, Roblox Desktop, Game Pass). |
| **5. Cloud VM Orchestration** | **Pluggable Multi-Cloud + Homelab Broker (BYOK-first, billing-ready)** | Unified `VmProviderAdapter` supporting **GPU.ai**, Windows GPU clouds (**AWS EC2 G5/G4dn**, **TensorDock**), fast Linux CPU clouds (**Fly.io**, **Hetzner**), and **Local/Homelab** (Docker/KVM/Proxmox), with suspend/resume and cost metering hooks. |
| **6. Streaming Protocol** | **Dual-Protocol Loaded on Demand** | **Sunshine + Moonlight** over WireGuard/relay for 60–120fps Windows & Linux GPU gaming (rumble/controller/HDR), plus **WebRTC (Selkies/GStreamer)** for instant Linux CPU/learning VMs and strict-NAT fallback. |
| **7. Console UX & Safety** | **AI-First Console + Friendly Grid + Family Safe Mode** | Household-paired devices boot straight to kid avatars + 4-symbol gamepad PIN login. Animated voice/controller Pepper companion entertains during VM warm-up and lives on the Guide-button overlay, backed by age-tiered AI guardrails and a Parent Web Dashboard. |
| **8. Open-Source Stack** | **MIT Monorepo** (iPXE + Alpine Linux + Rust Harness Daemon + TypeScript Control Plane + React 10-Foot Console UI) | Tiny `<500 KB` static Rust local daemon, contributor-friendly TypeScript backend & UI, reproducible QEMU netboot testing. |

---

## 2. End-to-End System Architecture

```mermaid
flowchart TD
    subgraph LocalPC["Any Computer (Thin Client — Zero Persistent Local OS)"]
        S0["Stage 0 Boot Stub\niPXE (<2MB Ethernet) OR\nPepper Seed (~40MB Wi-Fi/EFI)"]
        S1["Stage 1 RAM OS (tmpfs)\nCage Wayland Kiosk + Console UI\n+ pepper-harnessd (Rust)"]
        MOD["On-Demand RAM Modules\n/run/pepper/modules\n(WebRTC | Moonlight+WG | Voice | Local Sandbox)"]
        S0 -->|"1. Online Probe + HTTPS Fetch\n(SHA-256 Verified)"| S1
        S1 -->|"4. Hydrate Only Needed Files"| MOD
    end

    subgraph ControlPlane["PepperAi Control Plane (TypeScript API + SSE)"]
        BOOT["Netboot & Module Manifest CDN"]
        AUTH["Household Pairing & Kid PIN Auth"]
        AI["Pepper AI Harness & Intent Router\n(GPU.ai / OpenAI / Gemini / Anthropic / Safe Fallback)"]
        SAFE["Kid-Safety Guard & Parent Policy Engine\n(Age Tiers, Approvals, Time & Spend Caps)"]
        BROKER["Multi-Cloud + Homelab VM Broker\n(Metering, Auto-Suspend, Save Hydration)"]
        PARENT["Parent Companion Web Dashboard"]

        AI --> SAFE
        SAFE --> BROKER
        PARENT <--> SAFE
        PARENT <--> BROKER
    end

    subgraph CloudVMs["Rented Compute Tiers + Cloud Saves"]
        T0["Tier 0: Local RAM / Edge\nAI Tutor, Drawing, Mini-Games ($0/hr)"]
        T1["Tier 1: Linux CPU VM\nFly.io / Hetzner / Homelab\nSelkies WebRTC Stream"]
        T2L["Tier 2: Linux GPU VM\nGPU.ai (api.gpu.ai/v1)\nVulkan + Sunshine / WebRTC"]
        T2W["Tier 2: Windows GPU VM\nAWS G5 / TensorDock / Homelab\nSunshine + WireGuard + ViGEmBus"]
        SAVES["Persistent User Cloud Saves\n(S3 / R2 / Overlay Mount)"]

        SAVES -.->|"Hydrate Saves & App Layers"| T1
        SAVES -.->|"Hydrate Saves & App Layers"| T2L
        SAVES -.->|"Hydrate Saves & App Layers"| T2W
    end

    S0 -.->|"Fetch Stage 1"| BOOT
    S1 <-->|"2. Online Handshake -> Login"| AUTH
    S1 <-->|"3. Voice / Gamepad Request"| AI
    MOD <-->|"Fetch Module Chunks"| BOOT
    BROKER -->|"Provision / Resume"| T1
    BROKER -->|"Provision / Resume"| T2L
    BROKER -->|"Provision / Resume"| T2W
    T1 -.->|"WebRTC Video/Audio/Input"| MOD
    T2L -.->|"Moonlight / WebRTC"| MOD
    T2W -.->|"Moonlight + WireGuard"| MOD
    S1 --> T0
```

---

## 3. Boot-to-Play Sequence ("Straight to Login -> Transfer Loading Files")

```mermaid
sequenceDiagram
    participant PC as Thin Client (Stage 0 -> Stage 1)
    participant HD as pepper-harnessd (Local Rust)
    participant CP as Control Plane & Pepper AI
    participant VM as Rented Cloud VM (CPU or GPU)

    PC->>PC: Power on (iPXE or Pepper Seed Wi-Fi stub)
    PC->>CP: Probe online + GET /api/v1/boot/manifest
    CP-->>PC: Signed Stage 1 Harness squashfs URL + SHA-256
    PC->>HD: Load Stage 1 into tmpfs RAM & launch Cage Kiosk
    HD->>CP: Device Online Handshake (paired household token)
    CP-->>HD: Household Avatar Roster (straight to Login screen)
    Note over PC: Kid selects Avatar + 4-symbol Gamepad PIN
    HD->>CP: POST /api/v1/auth/kid-login
    CP-->>HD: Kid Session Token + Personalized Safe Catalog
    Note over PC: Kid says: "Hey Pepper, let's build a volcano in Minecraft!"
    HD->>CP: POST /api/v1/pepper/ask (intent + hardware capabilities)
    CP->>CP: Safety Check + Parent Policy + Spend Cap + 3-Tier Router
    CP-->>HD: Hydration Plan (RAM modules + Cloud VM spec + Warm-Up Mini-Game)
    par Transfer Local Loading Files
        HD->>CP: Stream moonlight-wg + voice-pack into /run/pepper/modules
    and Wake & Hydrate Cloud VM
        CP->>VM: Provision/Resume GPU VM + Mount Kid's Cloud Save Volume
    and Kid Warm-Up Experience
        PC->>PC: Pepper plays interactive volcano trivia with kid!
    end
    VM-->>CP: Stream Ready (Moonlight + WireGuard endpoint)
    CP-->>HD: SSE: session.ready
    HD->>VM: Connect low-latency encrypted stream (60-120fps)
    Note over PC,VM: Kid plays! Guide button summons Pepper AI Overlay anytime.
```

---

## 4. Smart 3-Tier Compute Routing

| Tier | Workload Examples | Compute Target | Streaming Protocol | Typical Est. Cost |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 0 — Local / Edge** | Pepper AI chat, voice tutoring, story studio, pixel sketchpad, math arcade | Local thin-client RAM module (`tmpfs`) | Native local canvas/WebView | **\$0.00 / hr** |
| **Tier 1 — Linux CPU VM** | Scratch, Python/VS Code, Safe Chromium browser, 2D indie games, digital art | Fast Linux CPU container/VM (`Fly.io`, `Hetzner`, `Homelab`) | **WebRTC** (Selkies-GStreamer) | **~\$0.03–\$0.08 / hr** |
| **Tier 2A — Linux GPU VM** | Minecraft Java + Shaders, Blender 3D, Steam/Proton titles, local AI art studio | On-demand Linux GPU VM (`GPU.ai`, `Homelab`) | **Sunshine + Moonlight** (or WebRTC fallback) | **~\$0.25–\$0.85 / hr** |
| **Tier 2B — Windows GPU VM** | Fortnite, Roblox Desktop, Xbox Game Pass, native Windows AAA games | Windows GPU VM (`TensorDock`, `AWS G5/G4dn`, `Homelab Windows PC`) | **Sunshine + Moonlight** over WireGuard/relay | **~\$0.50–\$1.20 / hr** |

---

## 5. Monorepo Layout

- [`os/netboot/`](file:///home/antigravity/jdmiami/PepperAi/os/netboot/) — Stage 0 iPXE (`<2 MB`), Stage 0 `Pepper Seed` Alpine Wi-Fi stub (`~40 MB`), Stage 1 Cage/Wayland kiosk packager, RAM module hydrator, and QEMU dev boot runner.
- [`os/vm-images/`](file:///home/antigravity/jdmiami/PepperAi/os/vm-images/) — Guest OS bootstrap images for Linux CPU WebRTC, Linux GPU Vulkan/Sunshine, and Windows GPU Sunshine/WireGuard VMs.
- [`packages/shared/`](file:///home/antigravity/jdmiami/PepperAi/packages/shared/) — Shared TypeScript domain schemas, curated kid-safe catalog, on-demand loading-file module manifests, and age-tier safety evaluator.
- [`packages/harness-daemon/`](file:///home/antigravity/jdmiami/PepperAi/packages/harness-daemon/) — Zero-dependency static Rust daemon (`pepper-harnessd`) managing online detection, hardware probing, SHA-256 verified RAM module hydration, and stream launching.
- [`apps/control-plane/`](file:///home/antigravity/jdmiami/PepperAi/apps/control-plane/) — Node.js/TypeScript Control Plane, Pepper AI Engine (GPU.ai / OpenAI / Gemini / Anthropic / Safe Fallback), Multi-Cloud + Homelab VM Broker, and Netboot Manifest Server.
- [`apps/console-ui/`](file:///home/antigravity/jdmiami/PepperAi/apps/console-ui/) — 10-foot Gamepad + Voice React Console OS Shell (Boot -> Straight-to-Login -> Pepper Home -> Live Hydration + Warm-Up Game -> Dual-Protocol Stream Viewport + Guide Overlay) AND integrated Parent Companion Web Dashboard (`/parent`).
