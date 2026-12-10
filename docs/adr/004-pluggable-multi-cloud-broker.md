# ADR-004: Pluggable Multi-Cloud + Homelab VM Broker (BYOK-First, Billing-Ready)

- **Status**: Accepted
- **Date**: 2026-12-09

## Context
As an open-source public repository supporting both Linux and Windows VMs, PepperAi cannot lock users to a single cloud vendor—nor should developers need paid cloud credits just to run or contribute to the OS locally.

## Decision
Design a unified `VmProviderAdapter` broker with:
- **GPU.ai** (`https://api.gpu.ai/v1`) for on-demand Linux GPU instances and OpenAI-compatible serverless inference.
- **Windows GPU Cloud Adapter** (TensorDock / AWS EC2 G5/G4dn) with automated PowerShell Sunshine + WireGuard bootstrap.
- **Linux CPU Cloud Adapter** (Fly.io Machines / Hetzner Cloud) for fast WebRTC containers.
- **Local / Homelab Adapter** (Docker / KVM / Proxmox / local Sunshine PC + zero-cost Interactive Sandbox) so anyone can develop or stream from home hardware for free.
- Built-in per-minute cost metering, auto-idle suspend, and parental spend cap hooks ready for future managed family credits.

## Consequences
- Zero vendor lock-in; BYOK works out of the box and transitions cleanly to a managed SaaS control plane later.
