#!/bin/sh
# PepperAi Stage 1 — RAM-Resident Pepper AI Harness Init (/sbin/init inside stage1-harness.squashfs)
# Immediately brings up pepper-harnessd, announces online presence to the Control Plane,
# hydrates the initial console loading module into /run/pepper/modules, and launches the Console Shell.

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

mount -t proc proc /proc 2>/dev/null || true
mount -t sysfs sysfs /sys 2>/dev/null || true
mount -t devtmpfs devtmpfs /dev 2>/dev/null || true
mkdir -p /run/pepper/modules /tmp /etc

if [ -f /run/pepper/resolv.conf ]; then
  cp /run/pepper/resolv.conf /etc/resolv.conf 2>/dev/null || true
fi

PEPPER_CONTROL_PLANE="http://10.0.2.2:4321"
PEPPER_MODE="pepper-seed-wifi"
PEPPER_SELFTEST="0"

if [ -f /run/pepper/runtime.env ]; then
  # shellcheck disable=SC1091
  . /run/pepper/runtime.env
fi

echo ""
echo "=========================================================="
echo "  PepperAi Stage 1 — AI Harness Running in RAM"
echo "  Control Plane: ${PEPPER_CONTROL_PLANE}"
echo "  Boot Mode:     ${PEPPER_MODE}"
echo "=========================================================="

export PEPPER_CONTROL_PLANE
export PEPPER_DEVICE_ID="dev-lenovo-80tj-live"
export PEPPER_MODULES_DIR="/run/pepper/modules"

/usr/local/bin/pepper-harnessd \
  --control-plane "$PEPPER_CONTROL_PLANE" \
  --bind 0.0.0.0:4322 \
  --modules-dir /run/pepper/modules &
HARNESS_PID=$!

# Wait for local pepper-harnessd HTTP API to come online
sleep 1
STATUS_JSON="$(curl -fsS http://127.0.0.1:4322/status 2>/dev/null || echo '{}')"
echo "[PepperStage1] Harness Status: ${STATUS_JSON}"

# Demonstrate live Stage 2 on-demand loading file transfer into RAM (SHA-256 verified)
HYDRATE_JSON="$(curl -fsS -X POST http://127.0.0.1:4322/hydrate \
  -H 'Content-Type: application/json' \
  -d '{"moduleId":"theme-kid-pack"}' 2>/dev/null || echo '{}')"
echo "[PepperStage1] Hydrated initial module: ${HYDRATE_JSON}"

echo "[PEPPERAI_STAGE1_ONLINE_READY] Straight-to-login harness ready at ${PEPPER_CONTROL_PLANE}"

if [ "$PEPPER_SELFTEST" = "1" ]; then
  if echo "$HYDRATE_JSON" | grep -q '"hydrated":true'; then
    echo "[PEPPERAI_SELFTEST_PASSED] UEFI -> Linux -> Stage 0 Online Probe -> SHA-256 Stage 1 SquashFS -> switch_root -> Rust pepper-harnessd -> HTTP Module Hydration VERIFIED!"
  else
    echo "[PEPPERAI_SELFTEST_FAILED] Module hydration failed: ${HYDRATE_JSON}"
  fi
  kill "$HARNESS_PID" 2>/dev/null || true
  sync
  poweroff -f
fi

# Launch graphical Cage Wayland Kiosk straight to login if installed in Stage 1 image
if command -v cage >/dev/null 2>&1 && command -v chromium >/dev/null 2>&1; then
  exec /usr/local/bin/cage-kiosk.sh
fi

echo ""
echo "PepperAi Stage 1 Console Shell active (graphical kiosk binary loads on full Stage 1 UI bundle)."
echo "Local Harness Daemon listening on http://127.0.0.1:4322/status"
exec /bin/sh
