#!/bin/sh
# PepperAi Stage 1 — Cage (Wayland Kiosk) Boot Launcher
# Runs immediately after Stage 1 RAM rootfs mounts:
#   1. Starts pepper-harnessd (static Rust daemon on 127.0.0.1:4322)
#   2. Launches single-window fullscreen Wayland kiosk directly to Pepper Console Login
set -eu

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/0}"
export WLR_LIBINPUT_NO_DEVICES=1
export PEPPER_CONTROL_PLANE="${PEPPER_CONTROL_PLANE:-http://10.0.2.2:4321}"
export PEPPER_UI_URL="${PEPPER_UI_URL:-${PEPPER_CONTROL_PLANE}}"

mkdir -p "$XDG_RUNTIME_DIR"
chmod 0700 "$XDG_RUNTIME_DIR"

echo "[PepperStage1] Starting pepper-harnessd local daemon..."
/usr/local/bin/pepper-harnessd --control-plane "$PEPPER_CONTROL_PLANE" --bind 127.0.0.1:4322 &

echo "[PepperStage1] Launching Cage Wayland Kiosk -> ${PEPPER_UI_URL}"
exec cage -s -- chromium \
  --kiosk \
  --ozone-platform=wayland \
  --enable-features=UseOzonePlatform,WebRTCPipeWireCapturer \
  --autoplay-policy=no-user-gesture-required \
  --no-first-run \
  --disable-infobars \
  "$PEPPER_UI_URL"
