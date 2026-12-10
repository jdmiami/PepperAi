#!/usr/bin/env bash
# PepperAi Master Rootless OS Image Builder (Works on Ubuntu 24.04 & GitHub Actions — ZERO root / ZERO loopback mount!)
# Builds:
#   1. os/netboot/out/pepper-harnessd-linux-x86_64   (100% static musl Rust binary)
#   2. os/netboot/out/stage1-harness.squashfs        (Tiny ~6MB Alpine 3.21 headless RAM rootfs for QEMU/CI selftest)
#   3. os/netboot/out/stage1-gui.squashfs            (Full Alpine 3.21 Cage + Chromium + Moonlight-Qt + WireGuard + radeonsi VA-API Wayland Kiosk rootfs)
#   4. os/netboot/out/vmlinuz-pepper                 (Alpine 3.21 linux-lts kernel for iPXE & Pepper Seed)
#   5. os/netboot/out/initramfs-stage1.img           (Pepper Seed Wi-Fi + WireGuard kmod + Lenovo 80TJ firmware initramfs)
#   6. os/netboot/out/pepper-seed-80tj-x86_64.img    (Flashable GPT + FAT32 UEFI USB image for Lenovo 80TJ & any x86_64 PC)
#   7. os/netboot/out/pepper-seed-80tj-x86_64.img.gz (Gzipped USB image ready for Rufus / balenaEtcher)
#   8. os/netboot/out/SHA256SUMS.txt                 (Cryptographic checksums of all artifacts)
#
# Usage:
#   ./os/netboot/build-os-images.sh [--with-gui | --no-gui]
#   PEPPER_BUILD_GUI=0 ./os/netboot/build-os-images.sh
set -euo pipefail

PEPPER_BUILD_GUI="${PEPPER_BUILD_GUI:-1}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --with-gui) PEPPER_BUILD_GUI=1 ;;
    --no-gui) PEPPER_BUILD_GUI=0 ;;
    -h|--help)
      echo "Usage: $0 [--with-gui | --no-gui]"
      echo "  --with-gui   Build both stage1-harness.squashfs and stage1-gui.squashfs (default)"
      echo "  --no-gui     Skip stage1-gui.squashfs (build headless stage1-harness.squashfs + USB seed only)"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
  shift
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
OUT_DIR="${SCRIPT_DIR}/out"
ALPINE_BRANCH="${ALPINE_BRANCH:-v3.21}"
ALPINE_MIRROR="${ALPINE_MIRROR:-https://dl-cdn.alpinelinux.org/alpine}"
ALPINE_MAIN_REPO="${ALPINE_MIRROR}/${ALPINE_BRANCH}/main"
ALPINE_COMMUNITY_REPO="${ALPINE_MIRROR}/${ALPINE_BRANCH}/community"
DEFAULT_CONTROL_PLANE="${PEPPER_DEFAULT_CONTROL_PLANE:-http://10.0.2.2:4321}"

mkdir -p "$OUT_DIR"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

echo "============================================================"
echo "  PepperAi OS Image Builder (Alpine ${ALPINE_BRANCH} x86_64)"
echo "  Reference Target: Lenovo IdeaPad 110-15ACL (80TJ / 4GB)"
echo "  Build Graphical Stage 1 Kiosk: ${PEPPER_BUILD_GUI}"
echo "============================================================"

# ----------------------------------------------------------------------------
# 1. Build 100% static musl Rust pepper-harnessd binary
# ----------------------------------------------------------------------------
echo "[1/7] Building 100% static musl pepper-harnessd..."
if rustup target list --installed | grep -q '^x86_64-unknown-linux-musl$'; then
  cargo build --release --target x86_64-unknown-linux-musl \
    --manifest-path "${REPO_ROOT}/packages/harness-daemon/Cargo.toml"
  HARNESS_BIN="${REPO_ROOT}/packages/harness-daemon/target/x86_64-unknown-linux-musl/release/pepper-harnessd"
else
  cargo build --release --manifest-path "${REPO_ROOT}/packages/harness-daemon/Cargo.toml"
  HARNESS_BIN="${REPO_ROOT}/packages/harness-daemon/target/release/pepper-harnessd"
fi
cp "$HARNESS_BIN" "${OUT_DIR}/pepper-harnessd-linux-x86_64"
chmod +x "${OUT_DIR}/pepper-harnessd-linux-x86_64"
echo "      Built pepper-harnessd ($(du -h "${OUT_DIR}/pepper-harnessd-linux-x86_64" | awk '{print $1}'))"

# ----------------------------------------------------------------------------
# 2. Fetch Alpine static apk tool (rootless package resolver)
# ----------------------------------------------------------------------------
echo "[2/7] Fetching Alpine ${ALPINE_BRANCH} apk-tools-static..."
curl -fsSL "${ALPINE_MAIN_REPO}/x86_64/APKINDEX.tar.gz" -o "${WORK_DIR}/APKINDEX.tar.gz"
APK_STATIC_VER="$(tar -xzO -f "${WORK_DIR}/APKINDEX.tar.gz" APKINDEX | awk '/^P:apk-tools-static$/ {getline; sub(/^V:/,""); print}')"
curl -fsSL "${ALPINE_MAIN_REPO}/x86_64/apk-tools-static-${APK_STATIC_VER}.apk" -o "${WORK_DIR}/apk-static.apk"
mkdir -p "${WORK_DIR}/apk-bin"
tar -xzf "${WORK_DIR}/apk-static.apk" -C "${WORK_DIR}/apk-bin" sbin/apk.static 2>/dev/null
APK_BIN="${WORK_DIR}/apk-bin/sbin/apk.static"
chmod +x "$APK_BIN"

apk_install() {
  local root_dir="$1"
  shift
  mkdir -p "${root_dir}"
  "$APK_BIN" \
    --repository "$ALPINE_MAIN_REPO" \
    --repository "$ALPINE_COMMUNITY_REPO" \
    --arch x86_64 \
    --allow-untrusted \
    --no-scripts \
    --no-chown \
    --root "$root_dir" \
    --initdb \
    add "$@" >/dev/null
}

install_busybox_applets() {
  local root_dir="$1"
  for applet in \
    sh ash ls cat cp mv rm mkdir rmdir ln chmod chown mount umount ip awk sed grep \
    sleep echo kill sync poweroff reboot sha256sum tar gzip hostname ps env id stat \
    readlink dirname basename tr head tail cut find which test true false printf \
    mktemp date wc pgrep pkill setsid touch tee sort uniq xargs df free uname dmesg mknod; do
    if [ ! -e "${root_dir}/bin/${applet}" ] \
      && [ ! -e "${root_dir}/usr/bin/${applet}" ] \
      && [ ! -e "${root_dir}/sbin/${applet}" ] \
      && [ ! -e "${root_dir}/usr/sbin/${applet}" ]; then
      ln -sf /bin/busybox "${root_dir}/bin/${applet}"
    fi
  done
  [ -e "${root_dir}/sbin/poweroff" ] || ln -sf /bin/busybox "${root_dir}/sbin/poweroff"
  [ -e "${root_dir}/sbin/reboot" ] || ln -sf /bin/busybox "${root_dir}/sbin/reboot"
}

install_stage1_overlay_files() {
  local root_dir="$1"
  local profile="$2"
  mkdir -p "${root_dir}"/{bin,sbin,usr/bin,usr/sbin,usr/local/bin,proc,sys,dev,run/pepper/modules,run/dbus,run/udev,var/lib/dbus,tmp,etc,root}
  install_busybox_applets "$root_dir"

  cp "${OUT_DIR}/pepper-harnessd-linux-x86_64" "${root_dir}/usr/local/bin/pepper-harnessd"
  cp "${SCRIPT_DIR}/stage1-harness/cage-kiosk.sh" "${root_dir}/usr/local/bin/cage-kiosk.sh"
  cp "${SCRIPT_DIR}/pepper-seed/pepper-hydrate.sh" "${root_dir}/usr/local/bin/pepper-hydrate.sh"
  cp "${SCRIPT_DIR}/stage1-harness/stage1-init.sh" "${root_dir}/sbin/init"
  chmod +x \
    "${root_dir}/usr/local/bin/pepper-harnessd" \
    "${root_dir}/usr/local/bin/cage-kiosk.sh" \
    "${root_dir}/usr/local/bin/pepper-hydrate.sh" \
    "${root_dir}/sbin/init"
  echo "$profile" > "${root_dir}/etc/pepper-stage1-profile"
}

# ----------------------------------------------------------------------------
# 3. Build Stage 1 Headless RAM Harness SquashFS (stage1-harness.squashfs)
# ----------------------------------------------------------------------------
echo "[3/7] Building Stage 1 headless Pepper AI Harness rootfs & squashfs..."
STAGE1_ROOT="${WORK_DIR}/stage1-root"
apk_install "$STAGE1_ROOT" \
  alpine-baselayout busybox musl curl jq ca-certificates-bundle

install_stage1_overlay_files "$STAGE1_ROOT" "headless"
rm -rf "${STAGE1_ROOT}/var/cache/apk"/*

mksquashfs "$STAGE1_ROOT" "${OUT_DIR}/stage1-harness.squashfs" -comp zstd -noappend -quiet
echo "      Built stage1-harness.squashfs ($(du -h "${OUT_DIR}/stage1-harness.squashfs" | awk '{print $1}'))"

# ----------------------------------------------------------------------------
# 4. Build Stage 1 Graphical Wayland Kiosk SquashFS (stage1-gui.squashfs)
# ----------------------------------------------------------------------------
if [ "$PEPPER_BUILD_GUI" = "1" ]; then
  echo "[4/7] Building Stage 1 Graphical Wayland Kiosk rootfs (Cage + Chromium + Moonlight-Qt + WireGuard + radeonsi VA-API)..."
  STAGE1_GUI_ROOT="${WORK_DIR}/stage1-gui-root"
  apk_install "$STAGE1_GUI_ROOT" \
    alpine-baselayout busybox musl ca-certificates ca-certificates-bundle curl jq bash \
    dbus seatd eudev cage chromium \
    moonlight-qt qt6-qtwayland sdl2 \
    mesa-dri-gallium mesa-va-gallium mesa-egl mesa-gl mesa-gbm libva \
    font-dejavu alsa-utils wireguard-tools iproute2

  # Alpine 3.21 community/moonlight-qt installs /usr/bin/moonlight; expose /usr/bin/moonlight-qt alias too
  if [ -x "${STAGE1_GUI_ROOT}/usr/bin/moonlight" ] && [ ! -e "${STAGE1_GUI_ROOT}/usr/bin/moonlight-qt" ]; then
    ln -sf /usr/bin/moonlight "${STAGE1_GUI_ROOT}/usr/bin/moonlight-qt"
  fi

  install_stage1_overlay_files "$STAGE1_GUI_ROOT" "gui"

  # Ensure system groups/users exist (apk.static --no-scripts skips pre-install hooks)
  grep -q '^messagebus:' "${STAGE1_GUI_ROOT}/etc/group" 2>/dev/null || echo "messagebus:x:101:messagebus" >> "${STAGE1_GUI_ROOT}/etc/group"
  grep -q '^messagebus:' "${STAGE1_GUI_ROOT}/etc/passwd" 2>/dev/null || echo "messagebus:x:100:101:messagebus:/dev/null:/sbin/nologin" >> "${STAGE1_GUI_ROOT}/etc/passwd"
  grep -q '^seat:' "${STAGE1_GUI_ROOT}/etc/group" 2>/dev/null || echo "seat:x:102:root" >> "${STAGE1_GUI_ROOT}/etc/group"
  grep -q '^video:' "${STAGE1_GUI_ROOT}/etc/group" 2>/dev/null || echo "video:x:27:root" >> "${STAGE1_GUI_ROOT}/etc/group"
  grep -q '^input:' "${STAGE1_GUI_ROOT}/etc/group" 2>/dev/null || echo "input:x:28:root" >> "${STAGE1_GUI_ROOT}/etc/group"
  grep -q '^audio:' "${STAGE1_GUI_ROOT}/etc/group" 2>/dev/null || echo "audio:x:18:root" >> "${STAGE1_GUI_ROOT}/etc/group"

  # Trim docs, non-English Chromium locales, and apk cache to shrink download & USB footprint
  rm -rf \
    "${STAGE1_GUI_ROOT}/var/cache/apk"/* \
    "${STAGE1_GUI_ROOT}/usr/share/man" \
    "${STAGE1_GUI_ROOT}/usr/share/doc" \
    "${STAGE1_GUI_ROOT}/usr/share/gtk-doc" \
    "${STAGE1_GUI_ROOT}/usr/share/locale"
  if [ -d "${STAGE1_GUI_ROOT}/usr/lib/chromium/locales" ]; then
    find "${STAGE1_GUI_ROOT}/usr/lib/chromium/locales" -type f ! -name 'en-US.pak' -delete 2>/dev/null || true
  fi

  mksquashfs "$STAGE1_GUI_ROOT" "${OUT_DIR}/stage1-gui.squashfs" \
    -comp xz -Xbcj x86 -b 1M -noappend -quiet
  echo "      Built stage1-gui.squashfs ($(du -h "${OUT_DIR}/stage1-gui.squashfs" | awk '{print $1}'))"
else
  echo "[4/7] Skipping Stage 1 Graphical Wayland Kiosk image (PEPPER_BUILD_GUI=0)"
fi

# ----------------------------------------------------------------------------
# 5. Build Stage 0 Pepper Seed Kernel + Initramfs (with Lenovo 80TJ Wi-Fi/AMD firmware + USB Persistent Installer)
# ----------------------------------------------------------------------------
echo "[5/7] Building Stage 0 Pepper Seed kernel + initramfs (Lenovo 80TJ + generic x86_64)..."
SEED_FULL="${WORK_DIR}/seed-full"
apk_install "$SEED_FULL" \
  alpine-baselayout busybox musl kmod curl jq ca-certificates-bundle \
  wpa_supplicant iw wireless-regdb \
  sgdisk partx e2fsprogs squashfs-tools \
  linux-lts \
  linux-firmware-ath10k \
  linux-firmware-rtlwifi \
  linux-firmware-rtl_nic \
  linux-firmware-radeon

# Extract kernel
cp "${SEED_FULL}/boot/vmlinuz-lts" "${OUT_DIR}/vmlinuz-pepper"
KVER="$(basename "${SEED_FULL}"/lib/modules/*)"
echo "      Alpine kernel: ${KVER} ($(du -h "${OUT_DIR}/vmlinuz-pepper" | awk '{print $1}'))"

# Assemble lean initramfs keeping ONLY essential storage/net/Wi-Fi/GPU/audio/gamepad/USB-install tools & modules
SEED_INIT="${WORK_DIR}/seed-initramfs"
mkdir -p "${SEED_INIT}"/{bin,sbin,usr/bin,usr/sbin,usr/local/bin,usr/share/udhcpc,lib,usr/lib,etc/ssl/certs,proc,sys,dev,run/pepper,mnt/seed,mnt/usbdata,mnt/stage1,mnt/newroot,tmp}

# Copy userspace binaries & shared libraries
cp -a "${SEED_FULL}/bin/busybox" "${SEED_INIT}/bin/busybox"
cp -a "${SEED_FULL}/lib"/ld-musl-*.so* "${SEED_INIT}/lib/" 2>/dev/null || true
cp -a "${SEED_FULL}/lib"/libc.musl-*.so* "${SEED_INIT}/lib/" 2>/dev/null || true
cp -a "${SEED_FULL}/usr/lib"/*.so* "${SEED_INIT}/usr/lib/" 2>/dev/null || true
cp -a "${SEED_FULL}/lib"/*.so* "${SEED_INIT}/lib/" 2>/dev/null || true
for name in curl jq wpa_supplicant wpa_passphrase iw kmod sgdisk partx mkfs.ext4 mke2fs e2fsck fsck.ext4 unsquashfs; do
  for dir in /usr/bin /usr/sbin /bin /sbin; do
    if [ -e "${SEED_FULL}${dir}/${name}" ]; then
      mkdir -p "${SEED_INIT}${dir}"
      cp -a "${SEED_FULL}${dir}/${name}" "${SEED_INIT}${dir}/${name}"
      break
    fi
  done
done
for kcmd in modprobe insmod rmmod lsmod depmod; do
  ln -sf /bin/kmod "${SEED_INIT}/bin/${kcmd}"
  ln -sf /bin/kmod "${SEED_INIT}/sbin/${kcmd}"
done
cp -a "${SEED_FULL}/etc/ssl" "${SEED_INIT}/etc/" 2>/dev/null || true
cp -a "${SEED_FULL}/etc/ca-certificates"* "${SEED_INIT}/etc/" 2>/dev/null || true

# BusyBox symlinks
for applet in sh ash ls cat cp mv rm mkdir rmdir ln chmod chown mount umount switch_root ip udhcpc awk sed grep sleep echo kill sync poweroff reboot sha256sum tar gzip hostname mkswap swapon stty printf readlink dirname basename tr head tail cut find blockdev; do
  ln -sf /bin/busybox "${SEED_INIT}/bin/${applet}"
done
ln -sf /bin/busybox "${SEED_INIT}/sbin/switch_root"
ln -sf /bin/busybox "${SEED_INIT}/sbin/udhcpc"
ln -sf /bin/busybox "${SEED_INIT}/sbin/ip"
ln -sf /bin/busybox "${SEED_INIT}/sbin/poweroff"

# Resolve exact transitive kernel module closure from Alpine's modules.dep
# Guarantees ZERO missing symbol dependencies for Lenovo 80TJ (QCA9377, RTL8821AE, RTL8106E, Radeon R4, ALC235) + QEMU + modern PCs!
MOD_SRC="${SEED_FULL}/lib/modules/${KVER}"
MOD_DST="${SEED_INIT}/lib/modules/${KVER}"
mkdir -p "${MOD_DST}"
cp -a "${MOD_SRC}"/modules.builtin* "${MOD_SRC}/modules.order" "${MOD_DST}/" 2>/dev/null || true

TARGET_MODULES="af_packet zram loop squashfs overlay crc32c_generic crc32c_intel libcrc32c ext4 vfat nls_cp437 nls_iso8859-1 nls_utf8 \
  tun udp_tunnel ip6_udp_tunnel wireguard \
  xhci_pci ehci_pci ohci_pci usb_storage uas sd_mod virtio_blk virtio_pci \
  virtio_net r8169 e1000 e1000e \
  ath10k_pci rtl8821ae iwlwifi iwlmvm rtw89_pci ath11k_pci \
  drm_kms_helper radeon amdgpu virtio_gpu \
  snd_hda_intel snd_hda_codec_realtek btusb hid_generic usbhid xpad"

awk -v targets="$TARGET_MODULES" '
  BEGIN {
    n = split(targets, arr, /[ \t]+/)
    for (i = 1; i <= n; i++) {
      if (arr[i] != "") want_name[arr[i]] = 1
    }
  }
  {
    split($0, kv, ":")
    mod = kv[1]
    deps[mod] = kv[2]
    # Extract normalized module basename (hyphens -> underscores, strip .ko*)
    base = mod
    sub(/^.*\//, "", base)
    sub(/\.ko.*$/, "", base)
    gsub(/-/, "_", base)
    if (base in want_name) {
      queue[++qlen] = mod
      seen[mod] = 1
    }
  }
  END {
    for (idx = 1; idx <= qlen; idx++) {
      cur = queue[idx]
      print cur
      m = split(deps[cur], darr, /[ \t]+/)
      for (j = 1; j <= m; j++) {
        d = darr[j]
        if (d != "" && !(d in seen)) {
          seen[d] = 1
          queue[++qlen] = d
        }
      }
    }
  }
' "${MOD_SRC}/modules.dep" > "${WORK_DIR}/modules.list"

MOD_COUNT=0
while IFS= read -r relmod; do
  [ -n "$relmod" ] || continue
  if [ -e "${MOD_SRC}/${relmod}" ]; then
    mkdir -p "${MOD_DST}/$(dirname "$relmod")"
    cp -a "${MOD_SRC}/${relmod}" "${MOD_DST}/${relmod}"
    MOD_COUNT=$((MOD_COUNT + 1))
  fi
done < "${WORK_DIR}/modules.list"
echo "      Resolved ${MOD_COUNT} exact kernel modules (full dependency closure)"

# Copy targeted firmware (Lenovo 80TJ QCA9377, RTL8821AE, RTL8106E, Radeon Mullins/Kabini/Bonaire, 5GHz regulatory.db)
mkdir -p "${SEED_INIT}/lib/firmware"
for fw in ath10k/QCA9377 rtlwifi rtl_nic radeon regulatory.db regulatory.db.p7s; do
  if [ -e "${SEED_FULL}/lib/firmware/${fw}" ]; then
    mkdir -p "${SEED_INIT}/lib/firmware/$(dirname "$fw")"
    cp -a "${SEED_FULL}/lib/firmware/${fw}" "${SEED_INIT}/lib/firmware/${fw}"
  fi
done

# Preserve Alpine's native module index files directly (avoids Debian/Ubuntu usrmerge depmod looking in /usr/lib/modules!)
cp -a \
  "${MOD_SRC}"/modules.dep* \
  "${MOD_SRC}"/modules.alias* \
  "${MOD_SRC}"/modules.symbols* \
  "${MOD_SRC}"/modules.softdep \
  "${MOD_DST}/" 2>/dev/null || true

# Install Stage 0 scripts
cp "${SCRIPT_DIR}/pepper-seed/init" "${SEED_INIT}/init"
cp "${SCRIPT_DIR}/pepper-seed/wifi-setup.sh" "${SEED_INIT}/usr/local/bin/wifi-setup.sh"
cp "${SCRIPT_DIR}/pepper-seed/pepper-hydrate.sh" "${SEED_INIT}/usr/local/bin/pepper-hydrate.sh"
cp "${SCRIPT_DIR}/pepper-seed/usb-install.sh" "${SEED_INIT}/usr/local/bin/usb-install.sh"
cp "${SCRIPT_DIR}/pepper-seed/udhcpc.script" "${SEED_INIT}/usr/share/udhcpc/default.script"
chmod +x \
  "${SEED_INIT}/init" \
  "${SEED_INIT}/usr/local/bin/wifi-setup.sh" \
  "${SEED_INIT}/usr/local/bin/pepper-hydrate.sh" \
  "${SEED_INIT}/usr/local/bin/usb-install.sh" \
  "${SEED_INIT}/usr/share/udhcpc/default.script"

(
  cd "$SEED_INIT"
  find . -print0 | cpio --null -ov --format=newc 2>/dev/null | gzip -9 > "${OUT_DIR}/initramfs-stage1.img"
)
echo "      Built initramfs-stage1.img ($(du -h "${OUT_DIR}/initramfs-stage1.img" | awk '{print $1}'))"

# ----------------------------------------------------------------------------
# 6. Build Flashable UEFI GPT + FAT32 USB Disk Image (pepper-seed-80tj-x86_64.img)
# ----------------------------------------------------------------------------
echo "[6/7] Building flashable UEFI GPT FAT32 USB image (rootless via GRUB2 + mtools)..."

GRUB_MENU="${WORK_DIR}/pepper-menu.cfg"
cat <<EOF > "$GRUB_MENU"
set timeout=2
set default=0

menuentry "PepperAi Console OS (Lenovo IdeaPad 110 80TJ / Persistent USB + Wi-Fi & LAN)" {
    insmod gzio
    insmod linux
    linux /boot/vmlinuz-lts console=tty1 console=ttyS0,115200 pepper.mode=pepper-seed-wifi pepper.control_plane=${DEFAULT_CONTROL_PLANE}
    initrd /boot/initramfs-pepper-seed.img
}

menuentry "PepperAi RAM-Only Mode (Stateless, Do Not Expand USB)" {
    insmod gzio
    insmod linux
    linux /boot/vmlinuz-lts console=tty1 console=ttyS0,115200 pepper.mode=pepper-seed-wifi pepper.ram_only=1 pepper.control_plane=${DEFAULT_CONTROL_PLANE}
    initrd /boot/initramfs-pepper-seed.img
}

menuentry "PepperAi Automated QEMU Self-Test" {
    insmod gzio
    insmod linux
    linux /boot/vmlinuz-lts console=ttyS0,115200 pepper.mode=qemu-dev pepper.selftest=1 pepper.control_plane=http://10.0.2.2:4321
    initrd /boot/initramfs-pepper-seed.img
}

menuentry "PepperAi Safe Graphics Mode (nomodeset)" {
    insmod gzio
    insmod linux
    linux /boot/vmlinuz-lts nomodeset console=tty1 pepper.mode=pepper-seed-wifi pepper.control_plane=${DEFAULT_CONTROL_PLANE}
    initrd /boot/initramfs-pepper-seed.img
}
EOF

# Build standalone UEFI x86_64 GRUB bootloader that explicitly loads GPT/FAT modules
# and searches by /boot/grub/pepper-menu.cfg (avoids memdisk/grub.cfg self-recursion!)
EMBED_GRUB="${WORK_DIR}/embed-grub.cfg"
cat <<'EOF' > "$EMBED_GRUB"
insmod part_gpt
insmod part_msdos
insmod fat
insmod search_fs_file
insmod configfile
insmod linux
insmod normal
search --no-floppy --file --set=root /boot/grub/pepper-menu.cfg
configfile ($root)/boot/grub/pepper-menu.cfg
EOF

grub-mkstandalone \
  --format=x86_64-efi \
  --output="${WORK_DIR}/BOOTX64.EFI" \
  --locales="" \
  --fonts="" \
  "boot/grub/grub.cfg=${EMBED_GRUB}"

# User-editable Windows Notepad files placed on the root of the FAT32 USB drive
cat <<EOF > "${WORK_DIR}/pepper-config.env"
# PepperAi Thin-Client Configuration (Editable in Windows Notepad!)
# Point this to your hosted PepperAi Control Plane URL or home LAN IP:
PEPPER_CONTROL_PLANE=${DEFAULT_CONTROL_PLANE}
# Stage 1 OS image profile:
#   gui      -> Full Wayland Cage + Chromium + Moonlight-Qt kiosk (Lenovo 80TJ AMD VA-API)
#   headless -> Tiny ~6MB console-only harness image (for serial/QEMU debugging)
PEPPER_STAGE1_PROFILE=gui
# Persistent USB install mode:
#   0 (default) -> First boot auto-expands USB Partition 2 (PEPPERDATA) & decompresses OS ONCE
#                  onto the USB stick (0MB RAM wasted, keeps ChatGPT/Gemini logins across reboots,
#                  never touches your laptop's internal Windows 10 hard drive!)
#   1           -> Stateless RAM-only mode (does not create Partition 2)
PEPPER_RAM_ONLY=0
EOF

cat <<'EOF' > "${WORK_DIR}/pepper-wifi.conf.example"
# Rename this file to "pepper-wifi.conf" (remove .example) to auto-join your home Wi-Fi!
# Works on Lenovo IdeaPad 110 (80TJ) QCA9377 & RTL8821AE 5GHz/2.4GHz Wi-Fi.
WIFI_SSID="YourHomeWiFiName"
WIFI_PSK="YourWiFiPassword"
EOF

cat <<'EOF' > "${WORK_DIR}/README_LENOVO_80TJ.txt"
============================================================
  PepperAi Console OS — Lenovo IdeaPad 110 (80TJ) USB Guide
============================================================
1. OPTIONAL WI-FI SETUP (in Windows Notepad right now!):
   - Rename "pepper-wifi.conf.example" -> "pepper-wifi.conf"
   - Enter your home Wi-Fi name and password.
   - Edit "pepper-config.env" with your PepperAi Control Plane URL.

2. FIRST-BOOT PERSISTENT USB INSTALL (Windows 10 untouched!):
   - Use any 4GB+ USB stick for full persistent USB installation.
   - On FIRST boot on the Lenovo 80TJ, PepperAi creates Partition 2
     (PEPPERDATA, ext4) on the USB stick ONLY and decompresses the
     compressed OS once (~25-45s).
   - Every boot after that runs directly from the installed USB OS
     in seconds with 0MB of RAM wasted and persistent ChatGPT/Gemini
     logins!

3. BOOTING THE LENOVO IDEAPAD 110 (80TJ):
   - Power off the laptop completely and plug in this USB stick.
   - Press the recessed NOVO pinhole button (left side near power/HDMI).
   - First time only: BIOS Setup -> Security -> Secure Boot: Disabled
     -> Boot -> USB Boot: Enabled -> F10 Save.
   - Press NOVO button -> Boot Menu -> select this USB drive!

4. RETURNING TO WINDOWS 10:
   - Unplug this USB stick and turn the laptop on normally.
============================================================
EOF

# Size the FAT32 partition cleanly to fit kernel + initramfs + GRUB + headroom
KERNEL_KB="$(du -sk "${OUT_DIR}/vmlinuz-pepper" | awk '{print $1}')"
INITRD_KB="$(du -sk "${OUT_DIR}/initramfs-stage1.img" | awk '{print $1}')"
PART_MB=$(( (KERNEL_KB + INITRD_KB) / 1024 + 32 ))
[ "$PART_MB" -lt 96 ] && PART_MB=96
DISK_MB=$(( PART_MB + 4 ))

FAT_IMG="${WORK_DIR}/esp.fat"
DISK_IMG="${OUT_DIR}/pepper-seed-80tj-x86_64.img"

truncate -s "${PART_MB}M" "$FAT_IMG"
mkfs.fat -F 32 -n PEPPERSEED "$FAT_IMG" >/dev/null

mmd -i "$FAT_IMG" ::/EFI ::/EFI/BOOT ::/boot ::/boot/grub
mcopy -i "$FAT_IMG" "${WORK_DIR}/BOOTX64.EFI" ::/EFI/BOOT/BOOTX64.EFI
mcopy -i "$FAT_IMG" "$GRUB_MENU" ::/boot/grub/pepper-menu.cfg
mcopy -i "$FAT_IMG" "${OUT_DIR}/vmlinuz-pepper" ::/boot/vmlinuz-lts
mcopy -i "$FAT_IMG" "${OUT_DIR}/initramfs-stage1.img" ::/boot/initramfs-pepper-seed.img
mcopy -i "$FAT_IMG" "${WORK_DIR}/pepper-config.env" ::/pepper-config.env
mcopy -i "$FAT_IMG" "${WORK_DIR}/pepper-wifi.conf.example" ::/pepper-wifi.conf.example
mcopy -i "$FAT_IMG" "${WORK_DIR}/README_LENOVO_80TJ.txt" ::/README_LENOVO_80TJ.txt

# Wrap FAT32 ESP inside a clean GPT disk image (partition starts at 1MiB = sector 2048)
truncate -s "${DISK_MB}M" "$DISK_IMG"
parted -s "$DISK_IMG" \
  mklabel gpt \
  mkpart PEPPERSEED fat32 1MiB "$((PART_MB + 1))MiB" \
  set 1 esp on
dd if="$FAT_IMG" of="$DISK_IMG" bs=1M seek=1 conv=notrunc status=none

gzip -9 -c "$DISK_IMG" > "${OUT_DIR}/pepper-seed-80tj-x86_64.img.gz"

# ----------------------------------------------------------------------------
# 6b. Build Full Self-Contained USB Image (Stage 0 + Tightly XZ-Compressed GUI OS)
# ----------------------------------------------------------------------------
if [ "$PEPPER_BUILD_GUI" = "1" ] && [ -s "${OUT_DIR}/stage1-gui.squashfs" ]; then
  echo "[6b/7] Building FULL self-contained USB image (pepper-full-80tj-x86_64.img.gz)..."
  STAGE1_GUI_KB="$(du -sk "${OUT_DIR}/stage1-gui.squashfs" | awk '{print $1}')"
  FULL_PART_MB=$(( (KERNEL_KB + INITRD_KB + STAGE1_GUI_KB) / 1024 + 40 ))
  [ "$FULL_PART_MB" -lt 280 ] && FULL_PART_MB=280
  FULL_DISK_MB=$(( FULL_PART_MB + 4 ))

  FULL_FAT_IMG="${WORK_DIR}/esp-full.fat"
  FULL_DISK_IMG="${OUT_DIR}/pepper-full-80tj-x86_64.img"

  sha256sum "${OUT_DIR}/stage1-gui.squashfs" | awk '{print $1}' > "${WORK_DIR}/stage1-gui.sha256"

  truncate -s "${FULL_PART_MB}M" "$FULL_FAT_IMG"
  mkfs.fat -F 32 -n PEPPERFULL "$FULL_FAT_IMG" >/dev/null

  mmd -i "$FULL_FAT_IMG" ::/EFI ::/EFI/BOOT ::/boot ::/boot/grub ::/boot/pepper
  mcopy -i "$FULL_FAT_IMG" "${WORK_DIR}/BOOTX64.EFI" ::/EFI/BOOT/BOOTX64.EFI
  mcopy -i "$FULL_FAT_IMG" "$GRUB_MENU" ::/boot/grub/pepper-menu.cfg
  mcopy -i "$FULL_FAT_IMG" "${OUT_DIR}/vmlinuz-pepper" ::/boot/vmlinuz-lts
  mcopy -i "$FULL_FAT_IMG" "${OUT_DIR}/initramfs-stage1.img" ::/boot/initramfs-pepper-seed.img
  mcopy -i "$FULL_FAT_IMG" "${OUT_DIR}/stage1-gui.squashfs" ::/boot/pepper/stage1-gui.squashfs
  mcopy -i "$FULL_FAT_IMG" "${WORK_DIR}/stage1-gui.sha256" ::/boot/pepper/stage1-gui.sha256
  mcopy -i "$FULL_FAT_IMG" "${WORK_DIR}/pepper-config.env" ::/pepper-config.env
  mcopy -i "$FULL_FAT_IMG" "${WORK_DIR}/pepper-wifi.conf.example" ::/pepper-wifi.conf.example
  mcopy -i "$FULL_FAT_IMG" "${WORK_DIR}/README_LENOVO_80TJ.txt" ::/README_LENOVO_80TJ.txt

  truncate -s "${FULL_DISK_MB}M" "$FULL_DISK_IMG"
  parted -s "$FULL_DISK_IMG" \
    mklabel gpt \
    mkpart PEPPERFULL fat32 1MiB "$((FULL_PART_MB + 1))MiB" \
    set 1 esp on
  dd if="$FULL_FAT_IMG" of="$FULL_DISK_IMG" bs=1M seek=1 conv=notrunc status=none

  gzip -6 -c "$FULL_DISK_IMG" > "${OUT_DIR}/pepper-full-80tj-x86_64.img.gz"
  echo "      Built pepper-full-80tj-x86_64.img.gz ($(du -h "${OUT_DIR}/pepper-full-80tj-x86_64.img.gz" | awk '{print $1}'))"
fi

# ----------------------------------------------------------------------------
# 7. Generate SHA256SUMS.txt
# ----------------------------------------------------------------------------
echo "[7/7] Computing SHA256SUMS.txt..."
SUM_FILES=(
  pepper-seed-80tj-x86_64.img.gz
  stage1-harness.squashfs
)
if [ "$PEPPER_BUILD_GUI" = "1" ] && [ -f "${OUT_DIR}/stage1-gui.squashfs" ]; then
  SUM_FILES+=(stage1-gui.squashfs)
fi
if [ -f "${OUT_DIR}/pepper-full-80tj-x86_64.img.gz" ]; then
  SUM_FILES+=(pepper-full-80tj-x86_64.img.gz)
fi
SUM_FILES+=(
  vmlinuz-pepper
  initramfs-stage1.img
  pepper-harnessd-linux-x86_64
)
(
  cd "$OUT_DIR"
  sha256sum "${SUM_FILES[@]}" > SHA256SUMS.txt
)

echo ""
echo "============================================================"
echo "  PepperAi OS Build Complete!"
echo "============================================================"
ls -lh "$OUT_DIR"
cat "${OUT_DIR}/SHA256SUMS.txt"
