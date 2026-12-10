#!/usr/bin/env bash
# Packages Stage 1 minimal Pepper AI Harness rootfs into a compressed squashfs + manifest.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
OUT_DIR="${REPO_ROOT}/os/netboot/out"
mkdir -p "$OUT_DIR"

echo "[PepperStage1] Building static Rust pepper-harnessd..."
cargo build --release --manifest-path "${REPO_ROOT}/packages/harness-daemon/Cargo.toml"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

mkdir -p "$WORK_DIR/rootfs"/{sbin,usr/local/bin,run/pepper/modules}
cp "${REPO_ROOT}/packages/harness-daemon/target/release/pepper-harnessd" "$WORK_DIR/rootfs/usr/local/bin/pepper-harnessd"
cp "${SCRIPT_DIR}/cage-kiosk.sh" "$WORK_DIR/rootfs/sbin/init"
chmod +x "$WORK_DIR/rootfs/usr/local/bin/pepper-harnessd" "$WORK_DIR/rootfs/sbin/init"

if command -v mksquashfs >/dev/null 2>&1; then
  mksquashfs "$WORK_DIR/rootfs" "${OUT_DIR}/stage1-harness.squashfs" -comp zstd -noappend
  SHA="$(sha256sum "${OUT_DIR}/stage1-harness.squashfs" | awk '{print $1}')"
  echo "[PepperStage1] Built ${OUT_DIR}/stage1-harness.squashfs (sha256: ${SHA})"
else
  tar -czf "${OUT_DIR}/stage1-harness.tar.gz" -C "$WORK_DIR/rootfs" .
  SHA="$(sha256sum "${OUT_DIR}/stage1-harness.tar.gz" | awk '{print $1}')"
  echo "[PepperStage1] mksquashfs not installed; packaged tarball ${OUT_DIR}/stage1-harness.tar.gz (sha256: ${SHA})"
fi
