#!/bin/sh
# PepperAi Stage 2 — On-Demand RAM Module Hydrator
# Downloads only the requested thin-client loading files into /run/pepper/modules (tmpfs)
# Usage: pepper-hydrate.sh <control_plane_url> <module_id> <expected_sha256>
set -eu

CONTROL_PLANE="${1:?control_plane_url required}"
MODULE_ID="${2:?module_id required}"
EXPECTED_SHA="${3:-}"

DEST_DIR="/run/pepper/modules/${MODULE_ID}"
ARCHIVE="/run/pepper/modules/${MODULE_ID}.bundle"

mkdir -p /run/pepper/modules "$DEST_DIR"

echo "[PepperHydrate] Streaming loading module '${MODULE_ID}' into RAM..."
curl -fsSL "${CONTROL_PLANE}/api/v1/modules/bundle/${MODULE_ID}" -o "$ARCHIVE"

if [ -n "$EXPECTED_SHA" ]; then
  ACTUAL_SHA="$(sha256sum "$ARCHIVE" | awk '{print $1}')"
  if [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then
    echo "[PepperHydrate] SHA-256 mismatch for ${MODULE_ID}: expected ${EXPECTED_SHA}, got ${ACTUAL_SHA}" >&2
    rm -f "$ARCHIVE"
    exit 1
  fi
fi

# Support squashfs or tar.zst/tar.gz module bundles transparently
if file "$ARCHIVE" 2>/dev/null | grep -qi squashfs; then
  mount -t squashfs -o loop,ro "$ARCHIVE" "$DEST_DIR"
else
  tar -xf "$ARCHIVE" -C "$DEST_DIR" 2>/dev/null || cp "$ARCHIVE" "$DEST_DIR/payload.bin"
fi

echo "[PepperHydrate] Ready at ${DEST_DIR}"
