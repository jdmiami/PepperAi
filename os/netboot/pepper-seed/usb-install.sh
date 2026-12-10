#!/bin/sh
# PepperAi Stage 0 — First-Boot USB Persistent Decompressor & Installer
# Safely expands unallocated space on the BOOT USB stick ONLY (never touches internal HDD/Windows 10!),
# creates Partition 2 (PEPPERDATA, ext4), decompresses stage1-gui.squashfs ONCE via unsquashfs onto
# the USB stick, and boots directly from the installed USB rootfs on every subsequent boot
# (0 MB RAM spent holding the OS image; Chromium ChatGPT/Gemini logins & modules persist across reboots).
#
# Usage:
#   usb-install.sh --attach-existing <boot_part1_dev>
#   usb-install.sh <boot_part1_dev> <squashfs_path> [expected_sha256]
# Exit codes:
#   0 -> Installed rootfs is mounted and ready at /mnt/usbdata/rootfs
#   1 -> Persistent USB install skipped/unavailable (caller falls back cleanly to squashfs/RAM mode)
set -eu

ATTACH_ONLY=0
if [ "${1:-}" = "--attach-existing" ]; then
  ATTACH_ONLY=1
  shift
fi

BOOT_PART1="${1:-}"
SQFS_PATH="${2:-}"
EXPECTED_SHA="${3:-}"
USB_DATA_MNT="${PEPPER_USBDATA_MNT:-/mnt/usbdata}"
MIN_FREE_MIB="${PEPPER_MIN_USB_FREE_MIB:-1200}"

if [ -z "$BOOT_PART1" ]; then
  echo "[PepperUSB] Missing boot partition; falling back to live mode."
  exit 1
fi

if [ "$ATTACH_ONLY" -eq 0 ] && { [ -z "$SQFS_PATH" ] || [ ! -s "$SQFS_PATH" ]; }; then
  echo "[PepperUSB] Missing squashfs source; falling back to live mode."
  exit 1
fi

derive_disk_and_part2() {
  case "$1" in
    /dev/nvme*p[0-9]*|/dev/mmcblk*p[0-9]*|/dev/loop*p[0-9]*)
      DISK="${1%p[0-9]*}"
      PART2="${DISK}p2"
      ;;
    /dev/sd[a-z][0-9]*|/dev/vd[a-z][0-9]*|/dev/hd[a-z][0-9]*|/dev/xvd[a-z][0-9]*)
      DISK="$(printf '%s' "$1" | sed 's/[0-9]*$//')"
      PART2="${DISK}2"
      ;;
    *)
      DISK=""
      PART2=""
      ;;
  esac
}

derive_disk_and_part2 "$BOOT_PART1"
if [ -z "$DISK" ] || [ ! -b "$DISK" ]; then
  echo "[PepperUSB] Cannot resolve parent block device for ${BOOT_PART1}; skipping USB install."
  exit 1
fi

if [ "$ATTACH_ONLY" -eq 1 ]; then
  [ -b "$PART2" ] || exit 1
  if command -v e2fsck >/dev/null 2>&1; then
    e2fsck -p "$PART2" >/dev/null 2>&1 || true
  fi
  mkdir -p "$USB_DATA_MNT"
  if mount -t ext4 -o rw,noatime "$PART2" "$USB_DATA_MNT" 2>/dev/null; then
    if [ -s "${USB_DATA_MNT}/.pepper-installed-sha256" ] && [ -x "${USB_DATA_MNT}/rootfs/sbin/init" ]; then
      echo "[PepperUSB] Attached existing installed PepperAi OS on ${PART2} — skipping download & decompression!"
      mkdir -p "${USB_DATA_MNT}/rootfs/var/lib/pepper/browser-profile" "${USB_DATA_MNT}/rootfs/var/lib/pepper/modules"
      exit 0
    fi
    umount "$USB_DATA_MNT" 2>/dev/null || true
  fi
  exit 1
fi

DISK_NAME="$(basename "$DISK")"
PART1_NAME="$(basename "$BOOT_PART1")"

# Check whether Partition 2 already exists on the USB stick
if [ ! -b "$PART2" ]; then
  # Ensure required partitioning & formatting tools exist in initramfs
  if ! command -v sgdisk >/dev/null 2>&1 || ! command -v mkfs.ext4 >/dev/null 2>&1; then
    echo "[PepperUSB] Partitioning/ext4 tools unavailable in initramfs; falling back to live mode."
    exit 1
  fi

  TOTAL_SECTORS="$(cat "/sys/block/${DISK_NAME}/size" 2>/dev/null || echo 0)"
  P1_START="$(cat "/sys/block/${DISK_NAME}/${PART1_NAME}/start" 2>/dev/null || echo 0)"
  P1_SIZE="$(cat "/sys/block/${DISK_NAME}/${PART1_NAME}/size" 2>/dev/null || echo 0)"
  P1_END=$(( P1_START + P1_SIZE ))

  if [ "$TOTAL_SECTORS" -le "$P1_END" ]; then
    echo "[PepperUSB] No unallocated space beyond ${BOOT_PART1}; running in live mode."
    exit 1
  fi

  FREE_MIB=$(( (TOTAL_SECTORS - P1_END) / 2048 ))
  if [ "$FREE_MIB" -lt "$MIN_FREE_MIB" ]; then
    echo "[PepperUSB] Only ${FREE_MIB} MiB free on ${DISK} (need >= ${MIN_FREE_MIB} MiB for persistent install); running in live mode."
    exit 1
  fi

  echo ""
  echo "=========================================================="
  echo "  PepperAi First-Boot USB Installer (${DISK})"
  echo "  Creating persistent PEPPERDATA partition (${FREE_MIB} MiB)"
  echo "  Internal laptop hard drive / Windows 10 is NOT touched!"
  echo "=========================================================="

  # Repair backup GPT header to true end of USB stick, then add Partition 2 (PEPPERDATA, Linux ext4)
  sgdisk -e "$DISK" >/dev/null 2>&1 || true
  if ! sgdisk -n 2:0:0 -t 2:8300 -c 2:PEPPERDATA "$DISK" >/dev/null 2>&1; then
    echo "[PepperUSB] Failed to create Partition 2 on ${DISK}; falling back to live mode."
    exit 1
  fi

  if command -v partx >/dev/null 2>&1; then
    partx -u "$DISK" 2>/dev/null || true
  fi
  if command -v blockdev >/dev/null 2>&1; then
    blockdev --rereadpt "$DISK" 2>/dev/null || true
  fi

  WAIT=0
  while [ ! -b "$PART2" ] && [ "$WAIT" -lt 6 ]; do
    sleep 1
    WAIT=$((WAIT + 1))
  done
  if [ ! -b "$PART2" ]; then
    echo "[PepperUSB] Kernel did not expose ${PART2} in time; falling back to live mode."
    exit 1
  fi

  echo "[PepperUSB] Formatting ${PART2} as journaled ext4 (PEPPERDATA)..."
  if ! mkfs.ext4 -F -q -m 1 -L PEPPERDATA "$PART2"; then
    echo "[PepperUSB] mkfs.ext4 failed on ${PART2}; falling back to live mode."
    exit 1
  fi
fi

# Safe automatic filesystem check in case previous shutdown was abrupt
if command -v e2fsck >/dev/null 2>&1; then
  e2fsck -p "$PART2" >/dev/null 2>&1 || true
fi

mkdir -p "$USB_DATA_MNT"
if ! mount -t ext4 -o rw,noatime "$PART2" "$USB_DATA_MNT" 2>/dev/null; then
  echo "[PepperUSB] Could not mount ${PART2} as ext4; falling back to live mode."
  exit 1
fi

if [ -z "$EXPECTED_SHA" ]; then
  EXPECTED_SHA="$(sha256sum "$SQFS_PATH" | awk '{print $1}')"
fi

STAMP_FILE="${USB_DATA_MNT}/.pepper-installed-sha256"
ROOTFS_DIR="${USB_DATA_MNT}/rootfs"
INSTALLED_SHA="$(cat "$STAMP_FILE" 2>/dev/null || true)"

if [ "$INSTALLED_SHA" = "$EXPECTED_SHA" ] && [ -x "${ROOTFS_DIR}/sbin/init" ]; then
  echo "[PepperUSB] Verified installed PepperAi OS on ${PART2} (sha256: ${INSTALLED_SHA}) — skipping decompression!"
  mkdir -p "${ROOTFS_DIR}/var/lib/pepper/browser-profile" "${ROOTFS_DIR}/var/lib/pepper/modules"
  exit 0
fi

if ! command -v unsquashfs >/dev/null 2>&1; then
  echo "[PepperUSB] unsquashfs binary missing; unmounting ${PART2} and falling back to live mode."
  umount "$USB_DATA_MNT" 2>/dev/null || true
  exit 1
fi

echo ""
echo "=========================================================="
echo "  Decompressing PepperAi Graphical OS onto USB (${PART2})"
echo "  One-time install (~25-45s) — future boots are instant!"
echo "=========================================================="

# Preserve persistent user logins & modules across OS upgrades
PERSIST_BAK="${USB_DATA_MNT}/.pepper-persist-backup"
rm -rf "$PERSIST_BAK"
if [ -d "${ROOTFS_DIR}/var/lib/pepper" ]; then
  mv "${ROOTFS_DIR}/var/lib/pepper" "$PERSIST_BAK" 2>/dev/null || true
fi

rm -rf "$ROOTFS_DIR"
mkdir -p "$ROOTFS_DIR"

if ! unsquashfs -f -d "$ROOTFS_DIR" "$SQFS_PATH"; then
  echo "[PepperUSB] ERROR: unsquashfs failed on ${PART2}; cleaning up and falling back."
  rm -rf "$ROOTFS_DIR"
  umount "$USB_DATA_MNT" 2>/dev/null || true
  exit 1
fi

mkdir -p "${ROOTFS_DIR}/var/lib/pepper/browser-profile" "${ROOTFS_DIR}/var/lib/pepper/modules"
if [ -d "$PERSIST_BAK" ]; then
  cp -a "${PERSIST_BAK}/." "${ROOTFS_DIR}/var/lib/pepper/" 2>/dev/null || true
  rm -rf "$PERSIST_BAK"
fi

printf '%s\n' "$EXPECTED_SHA" > "$STAMP_FILE"
sync
echo "[PepperUSB] Installed PepperAi OS persistently onto ${PART2} (sha256: ${EXPECTED_SHA})!"
exit 0
