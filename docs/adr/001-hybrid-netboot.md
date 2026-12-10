# ADR-001: Hybrid Bare-Metal Netboot (iPXE + Pepper Seed Wi-Fi Stub)

- **Status**: Accepted
- **Date**: 2026-12-09

## Context
PepperAi must turn "any computer" into a stateless thin-client console OS that boots just enough to verify internet connectivity, load the Pepper AI Harness straight to login, and pull loading files online. Pure iPXE (`<2 MB`) works reliably over wired Ethernet/PXE, but lacks drivers for almost all modern laptop Wi-Fi 6/6E/7 chipsets.

## Decision
Support **two Stage 0 entry points** that converge on the exact same HTTPS-fetched Stage 1 RAM image:
1. **Pure iPXE (`<2 MB`)** for wired Ethernet and LAN PXE fleets.
2. **Pepper Seed (`~40 MB` Alpine EFI/USB micro-kernel)** carrying modern Linux Wi-Fi + KMS + gamepad firmware so any home laptop connects over Wi-Fi and downloads Stage 1 into `tmpfs` RAM on every boot.

## Consequences
- Zero local OS installation or disk drift; every reboot starts clean and up-to-date.
- Works identically on wired mini-PCs, old Wi-Fi laptops, and QEMU dev VMs.
- Requires reliable SHA-256 verification of Stage 1 and Stage 2 overlays fetched over TLS.
