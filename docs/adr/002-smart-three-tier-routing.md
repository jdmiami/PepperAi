# ADR-002: Smart 3-Tier Compute Routing & On-Demand RAM Hydration

- **Status**: Accepted
- **Date**: 2026-12-09

## Context
Spinning up a costly cloud GPU VM just because a child wants to chat with Pepper, practice math, or draw wastes money and adds unnecessary latency. Conversely, trying to run modern 3D games locally defeats the thin-client goal.

## Decision
Implement **Smart 3-Tier Compute Routing** driven by the Pepper AI Harness:
- **Tier 0 (Local RAM / Edge)**: AI conversation, voice learning, stories, and ultra-light interactive sandboxes loaded into `tmpfs` (`$0/hr`).
- **Tier 1 (Rented Linux CPU VM)**: Coding, Scratch, safe Chromium, digital art, and 2D apps (`~$0.03–$0.08/hr`).
- **Tier 2 (Rented Linux or Windows GPU VM)**: 3D games, Blender, Steam/Proton, and native Windows anti-cheat titles (`~$0.25–$1.20/hr`).

Local thin-client modules (`stream-webrtc-selkies`, `stream-moonlight-wg`, `pepper-voice-pack`, `tier0-local-arcade`) are transferred over HTTPS into `/run/pepper/modules` strictly on demand.

## Consequences
- Cuts average household cloud spend dramatically by reserving GPU VMs for actual GPU workloads.
- Minimizes Stage 1 boot size so power-on to login happens in seconds.
