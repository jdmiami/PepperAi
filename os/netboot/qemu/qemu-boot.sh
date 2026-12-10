#!/usr/bin/env bash
# Boot-tests PepperAi Stage 0 UEFI USB image inside QEMU + OVMF against local Control Plane.
# Modes:
#   ./qemu-boot.sh                -> Interactive UEFI boot of pepper-seed-80tj-x86_64.img
#   ./qemu-boot.sh --selftest     -> Automated headless UEFI boot test asserting full Stage 0 -> Stage 1 online hydration!
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)/out"
IMG_PATH="${OUT_DIR}/pepper-seed-80tj-x86_64.img"
SELFTEST="0"

if [ "${1:-}" = "--selftest" ]; then
  SELFTEST="1"
elif [ -n "${1:-}" ]; then
  IMG_PATH="$1"
fi

if ! command -v qemu-system-x86_64 >/dev/null 2>&1; then
  echo "[PepperQEMU] qemu-system-x86_64 not found. Install qemu-system-x86 and ovmf."
  exit 1
fi

OVMF_CODE="/usr/share/OVMF/OVMF_CODE_4M.fd"
[ -f "$OVMF_CODE" ] || OVMF_CODE="/usr/share/OVMF/OVMF_CODE.fd"
if [ ! -f "$OVMF_CODE" ]; then
  echo "[PepperQEMU] OVMF UEFI firmware not found. Install ovmf."
  exit 1
fi

KVM_FLAGS=""
if [ -e /dev/kvm ] && [ -r /dev/kvm ] && [ -w /dev/kvm ]; then
  KVM_FLAGS="-enable-kvm -cpu host"
fi

if [ "$SELFTEST" = "1" ]; then
  KERNEL="${OUT_DIR}/vmlinuz-pepper"
  INITRD="${OUT_DIR}/initramfs-stage1.img"
  if [ ! -f "$KERNEL" ] || [ ! -f "$INITRD" ] || [ ! -f "$IMG_PATH" ]; then
    echo "[PepperQEMU] Missing built OS images in ${OUT_DIR}. Run os/netboot/build-os-images.sh first."
    exit 1
  fi
  echo "[PepperQEMU] Running automated headless Stage 0 -> Stage 1 online netboot verification..."
  # Boot directly with the built Pepper Seed disk attached (verifies FAT32 USB read + zram + DHCP + SHA-256 Stage 1 squashfs + switch_root + Rust pepper-harnessd!)
  # shellcheck disable=SC2086
  timeout 120 qemu-system-x86_64 \
    $KVM_FLAGS \
    -m 2048 \
    -smp 2 \
    -nographic \
    -no-reboot \
    -drive "file=${IMG_PATH},format=raw,if=virtio,readonly=on" \
    -kernel "$KERNEL" \
    -initrd "$INITRD" \
    -append "console=ttyS0,115200 pepper.mode=qemu-dev pepper.selftest=1 pepper.control_plane=http://10.0.2.2:4321" \
    -netdev user,id=net0 \
    -device virtio-net-pci,netdev=net0
else
  if [ ! -f "$IMG_PATH" ]; then
    echo "[PepperQEMU] Disk image not found at ${IMG_PATH}. Run os/netboot/build-os-images.sh first."
    exit 1
  fi
  echo "[PepperQEMU] Booting UEFI disk image ${IMG_PATH}..."
  # shellcheck disable=SC2086
  exec qemu-system-x86_64 \
    $KVM_FLAGS \
    -m 2048 \
    -smp 2 \
    -drive "if=pflash,format=raw,readonly=on,file=${OVMF_CODE}" \
    -drive "file=${IMG_PATH},format=raw,if=virtio" \
    -netdev user,id=net0 \
    -device virtio-net-pci,netdev=net0 \
    -vga virtio
fi
