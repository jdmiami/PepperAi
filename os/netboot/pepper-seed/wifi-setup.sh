#!/bin/sh
# Minimal Stage 0 Wi-Fi joiner for Pepper Seed (Lenovo 80TJ QCA9377/RTL8821AE + modern Intel/Realtek)
# Supports:
#   1. Simple Windows-Notepad config at /run/pepper/pepper-wifi.conf (WIFI_SSID=... / WIFI_PSK=...)
#   2. Standard wpa_supplicant.conf at /run/pepper/pepper-wifi.conf
#   3. Interactive scan + prompt on screen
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

if [ -f /run/pepper/pepper-wifi.conf ]; then
  if grep -q '^WIFI_SSID=' /run/pepper/pepper-wifi.conf; then
    WIFI_SSID=""
    WIFI_PSK=""
    # shellcheck disable=SC1091
    . /run/pepper/pepper-wifi.conf
    if [ -n "$WIFI_PSK" ]; then
      wpa_passphrase "$WIFI_SSID" "$WIFI_PSK" > "$WPA_CONF"
    else
      printf 'network={\n  ssid="%s"\n  key_mgmt=NONE\n}\n' "$WIFI_SSID" > "$WPA_CONF"
    fi
  else
    cp /run/pepper/pepper-wifi.conf "$WPA_CONF"
  fi
else
  echo "[PepperWiFi] Scanning nearby Wi-Fi networks on $WLAN_DEV..."
  iw dev "$WLAN_DEV" scan 2>/dev/null | grep -E "SSID:" | head -n 12 || true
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
udhcpc -n -q -t 12 -i "$WLAN_DEV" -s /usr/share/udhcpc/default.script
echo "[PepperWiFi] Connected on $WLAN_DEV!"
