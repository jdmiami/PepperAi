# Kid-Safe AI Guardrails, Login & Parental Controls

PepperAi is designed **kid-first**—combining console simplicity with defense-in-depth safety.

## 1. Zero-Typing Console Login

1. **One-Time Household Pairing**: A parent opens the Parent Companion Web Dashboard on their phone and enters the 6-character pairing code (or scans the QR code) shown on a newly booted PepperAi machine.
2. **Instant Online Greeting**: On every future boot, the thin client authenticates the hardware token over TLS and goes straight to the **Family Avatar Picker**.
3. **4-Symbol Gamepad PIN**: Kids sign in using 4 controller face symbols (`▲ ● ■ ★` / keys `1–4`)—no email addresses or complex passwords on a TV/gamepad.

## 2. Age-Tiered Profiles

| Tier | Typical Ages | Allowed Catalog | AI Guardrails | Network / Browser Policy |
| :--- | :--- | :--- | :--- | :--- |
| **`explorer`** | 5–8 | Curated E-rated games, drawing, stories, voice learning | Strict early-childhood persona, short encouraging sentences, zero external links, zero unmoderated chat | No open web browser; pre-approved domains only |
| **`builder`** | 9–12 | Scratch, Minecraft, Roblox (parent-approved), Blender, coding | Educational & creative helper, refuses unsafe/violent/PII prompts gently, logs summaries for parents | Safe sandboxed Chromium with allowlist |
| **`teen`** | 13–17 | Full approved Steam/Windows catalog + coding/creative tools | Age-appropriate assistant, blocks self-harm/illegal/explicit topics, respects quiet hours | Filtered Chromium with SafeSearch |
| **`parent`** | 18+ | Full access + Parent Companion Dashboard | Administrative diagnostics & VM broker controls | Unrestricted |

## 3. Parent Companion Dashboard (`/parent`)

Accessible from any phone or laptop browser:
- **1-Tap App Approvals**: When a kid asks Pepper for an unapproved game (e.g., a Windows GPU title), Pepper kindly submits an approval request; parents approve or deny in real time.
- **Playtime & Bedtime Locks**: Per-kid daily playtime minutes and automatic bedtime curfew.
- **Cloud GPU Budget Cap**: Hard monthly dollar ceiling + live per-minute active VM meter + 1-click **Save & Suspend** button.
- **BYOK Provider Vault**: Configure GPU.ai, Windows GPU cloud, Linux CPU cloud, Homelab, and LLM keys.
- **Transparent AI Activity Feed**: Parents see high-level topic & safety summaries of Pepper interactions and launches.
