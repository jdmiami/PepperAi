#!/bin/sh
# PepperAi Stage 1 & Stage 2 — Online RAM Hydrator
# Modes:
#   1. Stage 1 OS image hydration:
#        pepper-hydrate.sh --stage1 <control_plane_url> <dest_squashfs> [gui|headless]
#      When PEPPER_STAGE1_PROFILE=gui (default on real boot, forced headless when PEPPER_SELFTEST=1),
#      attempts /api/v1/os/stage1-gui.squashfs (verifying SHA-256 against /api/v1/os/manifest, with
#      /api/v1/boot/ fallback), and gracefully falls back to stage1-harness.squashfs if unavailable.
#   2. Stage 2 loading module hydration:
#        pepper-hydrate.sh <control_plane_url> <module_id> [expected_sha256]
set -eu

verify_sha256() {
  FILE_PATH="$1"
  EXPECTED="$2"
  LABEL="$3"

  if [ -z "$EXPECTED" ] || [ "$EXPECTED" = "null" ]; then
    return 0
  fi

  ACTUAL="$(sha256sum "$FILE_PATH" | awk '{print $1}')"
  if [ "$ACTUAL" != "$EXPECTED" ]; then
    echo "[PepperHydrate] SHA-256 mismatch for ${LABEL}: expected ${EXPECTED}, got ${ACTUAL}" >&2
    rm -f "$FILE_PATH"
    return 1
  fi
  echo "[PepperHydrate] SHA-256 verified (${LABEL}): ${ACTUAL}"
  return 0
}

download_first_ok() {
  OUT_FILE="$1"
  shift
  for URL in "$@"; do
    [ -n "$URL" ] || continue
    [ "$URL" = "null" ] && continue
    echo "[PepperHydrate] Trying ${URL}..."
    if curl -fsSL --connect-timeout 6 "$URL" -o "$OUT_FILE"; then
      if [ -s "$OUT_FILE" ]; then
        return 0
      fi
    fi
    rm -f "$OUT_FILE"
  done
  return 1
}

if [ "${1:-}" = "--stage1" ]; then
  CONTROL_PLANE="${2:?control_plane_url required}"
  DEST_SQFS="${3:?dest_squashfs path required}"
  PROFILE="${4:-${PEPPER_STAGE1_PROFILE:-gui}}"

  if [ "${PEPPER_SELFTEST:-0}" = "1" ]; then
    PROFILE="headless"
  fi

  BASE_URL="${CONTROL_PLANE%/}"
  RUN_DIR="${PEPPER_RUN_DIR:-/run/pepper}"
  OS_MANIFEST="${RUN_DIR}/os-manifest.json"
  BOOT_MANIFEST="${PEPPER_BOOT_MANIFEST:-${RUN_DIR}/boot-manifest.json}"
  RESOLVED_FILE="${RUN_DIR}/stage1.resolved-profile"

  mkdir -p "$RUN_DIR" "$(dirname "$DEST_SQFS")"

  # Fetch /api/v1/os/manifest if served by the Control Plane (best-effort)
  if ! curl -fsSL --connect-timeout 4 "${BASE_URL}/api/v1/os/manifest" -o "$OS_MANIFEST" 2>/dev/null; then
    rm -f "$OS_MANIFEST"
  fi
  if [ ! -s "$BOOT_MANIFEST" ]; then
    curl -fsSL --connect-timeout 4 "${BASE_URL}/api/v1/boot/manifest?deviceId=pepper-seed-$(hostname 2>/dev/null || echo thin)" -o "$BOOT_MANIFEST" 2>/dev/null || rm -f "$BOOT_MANIFEST"
  fi

  jq_manifest() {
    EXPR="$1"
    VAL=""
    if [ -s "$OS_MANIFEST" ]; then
      VAL="$(jq -r "$EXPR" "$OS_MANIFEST" 2>/dev/null || true)"
    fi
    if { [ -z "$VAL" ] || [ "$VAL" = "null" ]; } && [ -s "$BOOT_MANIFEST" ]; then
      VAL="$(jq -r "$EXPR" "$BOOT_MANIFEST" 2>/dev/null || true)"
    fi
    [ "$VAL" = "null" ] && VAL=""
    printf '%s' "$VAL"
  }

  if [ "$PROFILE" = "gui" ]; then
    LOCAL_GUI="${RUN_DIR}/local-stage1-gui.squashfs"
    LOCAL_GUI_SHA_FILE="${RUN_DIR}/local-stage1-gui.sha256"
    if [ -s "$LOCAL_GUI" ] && [ "${PEPPER_FORCE_NET_STAGE1:-0}" != "1" ]; then
      LOCAL_EXPECTED="$(awk '{print $1}' "$LOCAL_GUI_SHA_FILE" 2>/dev/null || true)"
      if verify_sha256 "$LOCAL_GUI" "$LOCAL_EXPECTED" "usb-stage1-gui.squashfs"; then
        mv "$LOCAL_GUI" "$DEST_SQFS"
        rm -f "$LOCAL_GUI_SHA_FILE"
        echo "gui" > "$RESOLVED_FILE"
        echo "[PepperHydrate] Loaded full 292MB Stage 1 GUI Kiosk directly from USB RAM cache!"
        exit 0
      fi
    fi

    GUI_URL="$(jq_manifest '.guiSquashfsUrl // .stage1.guiSquashfsUrl // .stage1Gui.url // .gui.url // .assets["stage1-gui.squashfs"].url // empty')"
    GUI_SHA="$(jq_manifest '.guiSha256 // .stage1.guiSha256 // .stage1Gui.sha256 // .gui.sha256 // .assets["stage1-gui.squashfs"].sha256 // empty')"

    echo "[PepperHydrate] Stage 1 profile=gui — attempting graphical kiosk squashfs..."
    if download_first_ok "$DEST_SQFS" \
      "$GUI_URL" \
      "${BASE_URL}/api/v1/os/stage1-gui.squashfs" \
      "${BASE_URL}/api/v1/boot/stage1-gui.squashfs"; then
      verify_sha256 "$DEST_SQFS" "$GUI_SHA" "stage1-gui.squashfs"
      echo "gui" > "$RESOLVED_FILE"
      echo "[PepperHydrate] Stage 1 GUI Kiosk image ready at ${DEST_SQFS}"
      exit 0
    fi

    echo "[PepperHydrate] GUI image not served by Control Plane; gracefully falling back to stage1-harness.squashfs..."
  fi

  HARNESS_URL="$(jq_manifest '.harnessSquashfsUrl // .stage1.harnessSquashfsUrl // .stage1Harness.url // .harness.url // .assets["stage1-harness.squashfs"].url // empty')"
  HARNESS_SHA="$(jq_manifest '.harnessSha256 // .stage1.harnessSha256 // .stage1Harness.sha256 // .harness.sha256 // .assets["stage1-harness.squashfs"].sha256 // empty')"

  echo "[PepperHydrate] Streaming Stage 1 headless harness squashfs into RAM..."
  if ! download_first_ok "$DEST_SQFS" \
    "$HARNESS_URL" \
    "${BASE_URL}/api/v1/os/stage1-harness.squashfs" \
    "${BASE_URL}/api/v1/boot/stage1-harness.squashfs"; then
    echo "[PepperHydrate] ERROR: Failed to download Stage 1 squashfs from ${BASE_URL}" >&2
    exit 1
  fi

  verify_sha256 "$DEST_SQFS" "$HARNESS_SHA" "stage1-harness.squashfs"
  echo "headless" > "$RESOLVED_FILE"
  echo "[PepperHydrate] Stage 1 headless harness ready at ${DEST_SQFS}"
  exit 0
fi

# Backward-compatible Stage 2 module hydration mode
CONTROL_PLANE="${1:?control_plane_url required}"
MODULE_ID="${2:?module_id required}"
EXPECTED_SHA="${3:-}"

DEST_DIR="/run/pepper/modules/${MODULE_ID}"
ARCHIVE="/run/pepper/modules/${MODULE_ID}.bundle"

mkdir -p /run/pepper/modules "$DEST_DIR"

echo "[PepperHydrate] Streaming loading module '${MODULE_ID}' into RAM..."
curl -fsSL "${CONTROL_PLANE}/api/v1/modules/bundle/${MODULE_ID}" -o "$ARCHIVE"

verify_sha256 "$ARCHIVE" "$EXPECTED_SHA" "$MODULE_ID"

# Support squashfs or tar.zst/tar.gz module bundles transparently
if file "$ARCHIVE" 2>/dev/null | grep -qi squashfs; then
  mount -t squashfs -o loop,ro "$ARCHIVE" "$DEST_DIR"
else
  tar -xf "$ARCHIVE" -C "$DEST_DIR" 2>/dev/null || cp "$ARCHIVE" "$DEST_DIR/payload.bin"
fi

echo "[PepperHydrate] Ready at ${DEST_DIR}"
