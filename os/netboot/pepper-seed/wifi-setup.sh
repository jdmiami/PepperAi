#!/bin/sh
# Minimal Stage 0 Wi-Fi joiner for Pepper Seed (modern Intel/Realtek/MediaTek Wi-Fi)
# Supports pre-seeded /boot/pepper-wifi.conf (from USB stick) or interactive scan.
set -eu

WLAN_DEV=""
for iface in /sys/class/net/wl*; do
  [ -e "$iface" ] || continue
  WLAN_DEV="$(basename "$iface")"
  break
done

if [ -z "$WLAN_DEV" ]; then
  echo "[PepperWiFi] No wireless interface detected."
  exit 1
fi

ip link set "$WLAN_DEV" up
WPA_CONF="/run/pepper/wpa_supplicant.conf"

if [ -f /boot/pepper-wifi.conf ]; then
  cp /boot/pepper-wifi.conf "$WPA_CONF"
else
  echo "[PepperWiFi] Scanning nearby Wi-Fi networks on $WLAN_DEV..."
  iw dev "$WLAN_DEV" scan | grep -E "SSID:" | head -n 12 || true
  printf "Enter Wi-Fi SSID: "
  read -r WIFI_SSID
  printf "Enter Wi-Fi Password: "
  stty -echo 2>/dev/null || true
  read -r WIFI_PSK
  stty echo 2>/dev/null || true
  echo ""
  wpa_passphrase "$WIFI_SSID" "$WIFI_PSK" > "$WPA_CONF"
fi

wpa_supplicant -B -i "$WLAN_DEV" -c "$WPA_CONF"
udhcpc -n -q -t 10 -i "$WLAN_DEV"
echo "[PepperWiFi] Connected on $WLAN_DEV!"
