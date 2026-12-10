#!/usr/bin/env bash
# Boot-tests PepperAi Stage 0 (iPXE ISO or Pepper Seed) inside QEMU/KVM
# pointing at the local Control Plane (http://10.0.2.2:4321 from inside QEMU user-net).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)/out"
ISO_PATH="${1:-${OUT_DIR}/pepper-ipxe.iso}"

if ! command -v qemu-system-x86_64 >/dev/null 2>&1; then
  echo "[PepperQEMU] qemu-system-x86_64 not found. Install QEMU (e.g. sudo apt-get install qemu-system-x86) to boot locally."
  exit 1
fi

if [ ! -f "$ISO_PATH" ]; then
  echo "[PepperQEMU] Boot image not found at ${ISO_PATH}."
  echo "[PepperQEMU] Build it first via:"
  echo "  docker build -f os/netboot/ipxe/Dockerfile.ipxe --output os/netboot/out os/netboot/ipxe"
  exit 1
fi

KVM_FLAGS=""
if [ -e /dev/kvm ]; then
  KVM_FLAGS="-enable-kvm -cpu host"
fi

echo "[PepperQEMU] Booting ${ISO_PATH} against Control Plane at http://10.0.2.2:4321..."
# shellcheck disable=SC2086
exec qemu-system-x86_64 \
  $KVM_FLAGS \
  -m 2048 \
  -smp 2 \
  -cdrom "$ISO_PATH" \
  -boot d \
  -netdev user,id=net0 \
  -device virtio-net-pci,netdev=net0 \
  -vga virtio \
  -display default,show-cursor=on
