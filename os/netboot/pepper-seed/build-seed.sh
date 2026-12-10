#!/usr/bin/env bash
# Builds the ~40MB Wi-Fi-capable "Pepper Seed" Stage 0 EFI/USB Alpine image.
# Requires Docker with privileged/loopback support or Alpine apk tools.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)/out"
mkdir -p "$OUT_DIR"

echo "[PepperSeed] Preparing Stage 0 initramfs bundle in ${OUT_DIR}..."

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

mkdir -p "$WORK_DIR/initramfs"/{bin,sbin,etc,proc,sys,dev,run,mnt,usr/local/bin}
cp "${SCRIPT_DIR}/init" "$WORK_DIR/initramfs/init"
cp "${SCRIPT_DIR}/wifi-setup.sh" "$WORK_DIR/initramfs/usr/local/bin/wifi-setup.sh"
cp "${SCRIPT_DIR}/pepper-hydrate.sh" "$WORK_DIR/initramfs/usr/local/bin/pepper-hydrate.sh"
chmod +x "$WORK_DIR/initramfs/init" \
  "$WORK_DIR/initramfs/usr/local/bin/wifi-setup.sh" \
  "$WORK_DIR/initramfs/usr/local/bin/pepper-hydrate.sh"

(
  cd "$WORK_DIR/initramfs"
  find . -print0 | cpio --null -ov --format=newc 2>/dev/null | gzip -9 > "${OUT_DIR}/pepper-seed-overlay.cpio.gz"
)

echo "[PepperSeed] Built overlay initramfs: ${OUT_DIR}/pepper-seed-overlay.cpio.gz"
echo "[PepperSeed] Combine with Alpine linux-lts kernel + linux-firmware-iwlwifi/rtw89 to flash a ~40MB FAT32 EFI USB stick."
