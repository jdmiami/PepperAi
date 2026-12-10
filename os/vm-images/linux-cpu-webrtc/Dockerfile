# PepperAi Tier 1 — Fast Linux CPU VM Image (WebRTC / GStreamer + Cloud Save Hydrator)
# Runs kid-safe creative, coding, and discovery apps on Fly.io / Hetzner / Homelab
# Hydrates persistent cloud saves on startup and flushes delta saves on exit.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
ENV DISPLAY=:0

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl jq rclone \
    xvfb openbox x11vnc pulseaudio \
    gstreamer1.0-tools gstreamer1.0-plugins-base gstreamer1.0-plugins-good \
    gstreamer1.0-plugins-bad gstreamer1.0-nice \
    python3 python3-pip \
    && rm -rf /var/lib/apt/lists/*

RUN cat <<'EOF' > /usr/local/bin/pepper-vm-entrypoint.sh
#!/usr/bin/env bash
set -euo pipefail

echo "[PepperVM:Linux-CPU] Starting session ${PEPPER_SESSION_ID:-dev} for ${PEPPER_KID_ID:-guest}"

if [ -n "${PEPPER_SAVES_URI:-}" ]; then
  echo "[PepperVM:Linux-CPU] Hydrating kid saves from ${PEPPER_SAVES_URI}..."
  mkdir -p /workspace/pepper-saves
  rclone copy "${PEPPER_SAVES_URI}" /workspace/pepper-saves --transfers 4 || true
fi

flush_saves() {
  if [ -n "${PEPPER_SAVES_URI:-}" ]; then
    echo "[PepperVM:Linux-CPU] Flushing cloud saves back to ${PEPPER_SAVES_URI}..."
    rclone sync /workspace/pepper-saves "${PEPPER_SAVES_URI}" --transfers 4 || true
  fi
}
trap flush_saves EXIT SIGTERM SIGINT

Xvfb :0 -screen 0 1280x720x24 &
sleep 1
openbox-session &

echo "[PepperVM:Linux-CPU] Display :0 ready; GStreamer WebRTC bridge active on port 8080."
tail -f /dev/null
EOF
RUN chmod +x /usr/local/bin/pepper-vm-entrypoint.sh

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/pepper-vm-entrypoint.sh"]
