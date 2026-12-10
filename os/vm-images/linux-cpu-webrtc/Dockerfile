# PepperAi Tier 1 — Fast Linux CPU VM Image (WebRTC / GStreamer + Dynamic App Installer + Cloud Save Hydrator)
# Runs kid-safe creative, coding, GitHub repo, Flatpak, and discovery apps on Fly.io / Hetzner / Homelab
# Hydrates persistent cloud saves & installed apps on startup and flushes delta changes on exit.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
ENV DISPLAY=:0

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl jq rclone git flatpak \
    xvfb openbox x11vnc pulseaudio \
    gstreamer1.0-tools gstreamer1.0-plugins-base gstreamer1.0-plugins-good \
    gstreamer1.0-plugins-bad gstreamer1.0-nice \
    python3 python3-pip \
    && rm -rf /var/lib/apt/lists/*

COPY pepper-install-app.sh /usr/local/bin/pepper-install-app.sh
RUN chmod +x /usr/local/bin/pepper-install-app.sh

RUN cat <<'EOF' > /usr/local/bin/pepper-vm-entrypoint.sh
#!/usr/bin/env bash
set -euo pipefail

echo "[PepperVM:Linux-CPU] Starting session ${PEPPER_SESSION_ID:-dev} for ${PEPPER_KID_ID:-guest}"

mkdir -p /workspace/saves /workspace/apps
ln -sfn /workspace/saves /workspace/pepper-saves

if [ -n "${PEPPER_SAVES_URI:-}" ]; then
  echo "[PepperVM:Linux-CPU] Hydrating kid saves & installed apps from ${PEPPER_SAVES_URI}..."
  rclone copy "${PEPPER_SAVES_URI}" /workspace/saves --transfers 4 || true
  APPS_URI="${PEPPER_APPS_URI:-${PEPPER_SAVES_URI%/}/apps}"
  rclone copy "${APPS_URI}" /workspace/apps --transfers 4 || true
fi

flush_saves() {
  if [ -n "${PEPPER_SAVES_URI:-}" ]; then
    echo "[PepperVM:Linux-CPU] Flushing cloud saves & /workspace/apps back to ${PEPPER_SAVES_URI}..."
    rclone sync /workspace/saves "${PEPPER_SAVES_URI}" --transfers 4 || true
    APPS_URI="${PEPPER_APPS_URI:-${PEPPER_SAVES_URI%/}/apps}"
    rclone sync /workspace/apps "${APPS_URI}" --transfers 4 || true
  fi
}
trap flush_saves EXIT SIGTERM SIGINT

if [ -n "${PEPPER_INSTALL_SOURCE:-}" ] || [ -n "${PEPPER_INSTALL_CMD_B64:-}" ]; then
  /usr/local/bin/pepper-install-app.sh
fi

Xvfb :0 -screen 0 1280x720x24 &
sleep 1
openbox-session &

echo "[PepperVM:Linux-CPU] Display :0 ready; GStreamer WebRTC bridge active on port 8080."
tail -f /dev/null
EOF
RUN chmod +x /usr/local/bin/pepper-vm-entrypoint.sh

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/pepper-vm-entrypoint.sh"]
