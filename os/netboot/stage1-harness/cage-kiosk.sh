#!/bin/sh
# PepperAi Stage 1 — Cage (Wayland Kiosk) Boot Launcher
# Tuned for 4GB RAM thin clients (Lenovo IdeaPad 110-15ACL / 80TJ / AMD Radeon R4 GCN 2.0 UVD 4.2):
#   1. Starts eudev, D-Bus (system + session), and seatd cleanly for bare-metal DRM/KMS & input devices
#   2. Launches Cage Wayland kiosk compositor with pepper-harnessd inheriting live WAYLAND_DISPLAY
#   3. Runs Chromium with radeonsi VA-API decode, 512MB JS heap cap, persistent session profile,
#      and popup/new-window support for the Mini Browser Auth Window (ChatGPT / Gemini logins)
set -eu

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/0}"
export WLR_LIBINPUT_NO_DEVICES=1
export LIBVA_DRIVER_NAME="${LIBVA_DRIVER_NAME:-radeonsi}"
export SDL_VIDEODRIVER="${SDL_VIDEODRIVER:-wayland}"
export QT_QPA_PLATFORM="${QT_QPA_PLATFORM:-wayland}"
export PEPPER_CONTROL_PLANE="${PEPPER_CONTROL_PLANE:-http://10.0.2.2:4321}"
export PEPPER_UI_URL="${PEPPER_UI_URL:-${PEPPER_CONTROL_PLANE}}"
case "$PEPPER_UI_URL" in
  *harness=*) ;;
  *#*)
    UI_BASE="${PEPPER_UI_URL%%#*}"
    UI_FRAG="#${PEPPER_UI_URL#*#}"
    case "$UI_BASE" in
      *\?*) PEPPER_UI_URL="${UI_BASE}&harness=1${UI_FRAG}" ;;
      *) PEPPER_UI_URL="${UI_BASE}?harness=1${UI_FRAG}" ;;
    esac
    ;;
  *\?*) PEPPER_UI_URL="${PEPPER_UI_URL}&harness=1" ;;
  *) PEPPER_UI_URL="${PEPPER_UI_URL}?harness=1" ;;
esac
export PEPPER_UI_URL
export PEPPER_MODULES_DIR="${PEPPER_MODULES_DIR:-/run/pepper/modules}"
export PEPPER_BROWSER_PROFILE="${PEPPER_BROWSER_PROFILE:-/tmp/pepper-browser-profile}"
export PEPPER_STAGE1_PROFILE="${PEPPER_STAGE1_PROFILE:-gui}"

mkdir -p "$XDG_RUNTIME_DIR" "$PEPPER_BROWSER_PROFILE" /run/dbus /var/lib/dbus /run/udev /dev/shm /tmp
chmod 0700 "$XDG_RUNTIME_DIR"
chmod 1777 /tmp /dev/shm 2>/dev/null || true

if ! grep -q ' /dev/shm ' /proc/mounts 2>/dev/null; then
  mount -t tmpfs -o mode=1777,size=256M tmpfs /dev/shm 2>/dev/null || true
fi

# 1. Start udevd if installed so libinput/wlroots classify Lenovo 80TJ keyboard, touchpad & gamepads
if command -v udevd >/dev/null 2>&1; then
  if ! pgrep -x udevd >/dev/null 2>&1; then
    udevd --daemon 2>/dev/null || true
  fi
  if command -v udevadm >/dev/null 2>&1; then
    udevadm trigger --type=subsystems --action=add 2>/dev/null || true
    udevadm trigger --type=devices --action=add 2>/dev/null || true
    udevadm settle --timeout=5 2>/dev/null || true
  fi
fi

# 2. Start D-Bus (system + session) cleanly if present
if command -v dbus-daemon >/dev/null 2>&1; then
  if command -v dbus-uuidgen >/dev/null 2>&1; then
    dbus-uuidgen --ensure 2>/dev/null || true
  fi
  if [ -f /etc/dbus-1/system.conf ] && [ ! -S /run/dbus/system_bus_socket ]; then
    dbus-daemon --system --fork 2>/dev/null || true
  fi
  if [ ! -S "${XDG_RUNTIME_DIR}/bus" ]; then
    dbus-daemon --session --fork --address="unix:path=${XDG_RUNTIME_DIR}/bus" 2>/dev/null || true
  fi
  export DBUS_SESSION_BUS_ADDRESS="unix:path=${XDG_RUNTIME_DIR}/bus"
fi

# 3. Start seatd cleanly if present so Cage grabs DRM/KMS + input without rootless seat errors
if command -v seatd >/dev/null 2>&1; then
  if [ ! -S /run/seatd.sock ]; then
    seatd -u root -g root -l error >/tmp/seatd.log 2>&1 &
    SEAT_WAIT=0
    while [ ! -S /run/seatd.sock ] && [ "$SEAT_WAIT" -lt 3 ]; do
      sleep 1
      SEAT_WAIT=$((SEAT_WAIT + 1))
    done
  fi
  if [ -S /run/seatd.sock ]; then
    export SEATD_SOCK=/run/seatd.sock
    export LIBSEAT_BACKEND=seatd
  fi
fi

# 4. Unmute audio output gently if ALSA utilities are present
if command -v amixer >/dev/null 2>&1; then
  amixer -q sset Master 85% unmute 2>/dev/null || true
  amixer -q sset PCM 85% unmute 2>/dev/null || true
fi

CHROMIUM_BIN=""
if command -v chromium >/dev/null 2>&1; then
  CHROMIUM_BIN="$(command -v chromium)"
elif command -v chromium-browser >/dev/null 2>&1; then
  CHROMIUM_BIN="$(command -v chromium-browser)"
else
  echo "[PepperStage1] ERROR: chromium binary not found in PATH." >&2
  exit 1
fi

# Hand off any pre-kiosk pepper-harnessd instance so the daemon inside Cage inherits live WAYLAND_DISPLAY
if [ -n "${PEPPER_HARNESS_PID:-}" ]; then
  kill "$PEPPER_HARNESS_PID" 2>/dev/null || true
  sleep 1
fi

SESSION_WRAPPER="/tmp/pepper-cage-session.sh"
cat <<'EOF' > "$SESSION_WRAPPER"
#!/bin/sh
set -eu

if [ -x /usr/local/bin/pepper-harnessd ] && ! pgrep -x pepper-harnessd >/dev/null 2>&1; then
  echo "[PepperStage1] Starting pepper-harnessd inside Wayland session (WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-unset})..."
  /usr/local/bin/pepper-harnessd \
    --control-plane "${PEPPER_CONTROL_PLANE}" \
    --bind 0.0.0.0:4322 \
    --modules-dir "${PEPPER_MODULES_DIR}" >/tmp/pepper-harnessd.log 2>&1 &
fi

SANDBOX_FLAG=""
if [ "$(id -u)" -eq 0 ]; then
  SANDBOX_FLAG="--no-sandbox"
fi

# shellcheck disable=SC2086
exec "${PEPPER_CHROMIUM_BIN}" \
  ${SANDBOX_FLAG} \
  --ozone-platform=wayland \
  --enable-features=UseOzonePlatform,VaapiVideoDecoder,WebRTCPipeWireCapturer \
  --ignore-gpu-blocklist \
  --disable-dev-shm-usage \
  --js-flags="--max-old-space-size=512" \
  --user-data-dir="${PEPPER_BROWSER_PROFILE}" \
  --disable-popup-blocking \
  --start-fullscreen \
  --app="${PEPPER_UI_URL}" \
  --autoplay-policy=no-user-gesture-required \
  --no-first-run \
  --no-default-browser-check \
  --disable-infobars \
  --disable-session-crashed-bubble
EOF
chmod +x "$SESSION_WRAPPER"
export PEPPER_CHROMIUM_BIN="$CHROMIUM_BIN"

echo "[PepperStage1] Launching Cage Wayland Kiosk (LIBVA_DRIVER_NAME=${LIBVA_DRIVER_NAME}) -> ${PEPPER_UI_URL}"
exec cage -s -- "$SESSION_WRAPPER"
