# ADR-003: Dual Streaming Protocol (Sunshine/Moonlight + WebRTC)

- **Status**: Accepted
- **Date**: 2026-12-09

## Context
PepperAi runs both Linux CPU/creative VMs and Windows/Linux GPU gaming VMs from Day 1. No single streaming stack optimizes both strict-NAT zero-config CPU desktops and 120fps low-latency controller gaming with rumble/HDR on Windows.

## Decision
Load streaming clients dynamically as on-demand RAM modules:
1. **Sunshine + Moonlight (over WireGuard/relay)** for Tier 2 Windows and Linux GPU gaming VMs.
2. **WebRTC (Selkies-GStreamer)** for Tier 1 Linux CPU/learning VMs and as an automatic strict-NAT / browser-compatible fallback.

## Consequences
- Kids get console-grade 60–120fps gameplay on Windows & Linux GPU VMs while keeping instant browser-native connectivity for Linux CPU workloads.
- Neither client bloat is bundled in Stage 0; only the required module downloads into RAM when a session starts.
