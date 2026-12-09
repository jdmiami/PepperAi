# PepperAi Tier 1 — Fast Linux CPU VM Image (WebRTC via Selkies-GStreamer)
# Runs kid-safe creative, coding, and discovery apps on Fly.io / Hetzner / Homelab
# Hydrates persistent cloud saves on startup and flushes delta saves on exit.
FROM ghcr.io/selkies-project/selkies-gstreamer/gst-web:latest

USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    python3 python3-pip \
    rclone \
    curl jq \
    && rm -rf /var/lib/apt/lists/*

# PepperAi Cloud Save Hydration & Auto-Idle Hook
RUN cat <<'EOF' > /usr/local/bin/pepper-vm-entrypoint.sh
#!/usr/bin/env bash
set -euo pipefail

echo "[PepperVM:Linux-CPU] Starting session ${PEPPER_SESSION_ID:-dev} for ${PEPPER_KID_ID:-guest}"

if [ -n "${PEPPER_SAVES_URI:-}" ]; then
  echo "[PepperVM:Linux-CPU] Hydrating kid saves from ${PEPPER_SAVES_URI}..."
  mkdir -p /home/user/pepper-saves
  rclone copy "${PEPPER_SAVES_URI}" /home/user/pepper-saves --transfers 4 || true
fi

flush_saves() {
  if [ -n "${PEPPER_SAVES_URI:-}" ]; then
    echo "[PepperVM:Linux-CPU] Flushing cloud saves back to ${PEPPER_SAVES_URI}..."
    rclone sync /home/user/pepper-saves "${PEPPER_SAVES_URI}" --transfers 4 || true
  fi
}
trap flush_saves EXIT SIGTERM SIGINT

exec /entrypoint.sh "$@"
EOF
RUN chmod +x /usr/local/bin/pepper-vm-entrypoint.sh

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/pepper-vm-entrypoint.sh"]
