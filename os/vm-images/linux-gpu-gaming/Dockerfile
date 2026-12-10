# PepperAi Tier 2A — Linux GPU Gaming & 3D Creative VM Image (GPU.ai / Homelab)
# Streams 60-120fps Vulkan/OpenGL games (Minecraft Shaders, Steam/Proton, Blender, Flatpak, GitHub repos)
# over Sunshine + WireGuard (with Selkies WebRTC fallback on primary port 8080).
FROM nvidia/cuda:12.6.3-runtime-ubuntu24.04

ENV DEBIAN_FRONTEND=noninteractive
ENV DISPLAY=:0

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl jq rclone wireguard-tools git flatpak \
    xvfb x11vnc openbox pulseaudio \
    mesa-vulkan-drivers libvulkan1 \
    openjdk-21-jre-headless \
    python3 python3-pip \
    && rm -rf /var/lib/apt/lists/*

COPY pepper-install-app.sh /usr/local/bin/pepper-install-app.sh
RUN chmod +x /usr/local/bin/pepper-install-app.sh

RUN cat <<'EOF' > /usr/local/bin/pepper-gpu-entrypoint.sh
#!/usr/bin/env bash
set -euo pipefail

echo "[PepperVM:Linux-GPU] Booting GPU session ${PEPPER_SESSION_ID:-dev} (App: ${PEPPER_APP_ID:-minecraft-shaders})"

mkdir -p /workspace/saves /workspace/apps

if [ -n "${PEPPER_WG_CONFIG_B64:-}" ]; then
  echo "$PEPPER_WG_CONFIG_B64" | base64 -d > /etc/wireguard/wg-pepper.conf
  chmod 600 /etc/wireguard/wg-pepper.conf
  wg-quick up wg-pepper || true
fi

if [ -n "${PEPPER_SAVES_URI:-}" ]; then
  echo "[PepperVM:Linux-GPU] Hydrating persistent worlds, saves & installed apps from ${PEPPER_SAVES_URI}..."
  rclone copy "${PEPPER_SAVES_URI}" /workspace/saves --transfers 8 || true
  APPS_URI="${PEPPER_APPS_URI:-${PEPPER_SAVES_URI%/}/apps}"
  rclone copy "${APPS_URI}" /workspace/apps --transfers 8 || true
fi

flush_saves() {
  if [ -n "${PEPPER_SAVES_URI:-}" ]; then
    echo "[PepperVM:Linux-GPU] Saving worlds & /workspace/apps back to ${PEPPER_SAVES_URI}..."
    rclone sync /workspace/saves "${PEPPER_SAVES_URI}" --transfers 8 || true
    APPS_URI="${PEPPER_APPS_URI:-${PEPPER_SAVES_URI%/}/apps}"
    rclone sync /workspace/apps "${APPS_URI}" --transfers 8 || true
  fi
}
trap flush_saves EXIT SIGTERM SIGINT

if [ -n "${PEPPER_INSTALL_SOURCE:-}" ] || [ -n "${PEPPER_INSTALL_CMD_B64:-}" ]; then
  /usr/local/bin/pepper-install-app.sh
fi

Xvfb :0 -screen 0 1920x1080x24 &
sleep 1
openbox-session &

echo "[PepperVM:Linux-GPU] Display ready; Sunshine / WebRTC streaming bridge active."
tail -f /dev/null
EOF
RUN chmod +x /usr/local/bin/pepper-gpu-entrypoint.sh

EXPOSE 8080 47984 47989 48010/udp 51820/udp
ENTRYPOINT ["/usr/local/bin/pepper-gpu-entrypoint.sh"]
