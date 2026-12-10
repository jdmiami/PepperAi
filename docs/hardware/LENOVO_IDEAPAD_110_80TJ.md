# Reference Thin-Client Target: Lenovo IdeaPad 110-15ACL (Machine Type `80TJ`)

This laptop is **PepperAi's #1 real-world reference target**—proving how a budget 2016 laptop crippled by Windows 10 paging (`~950 pages/sec` on 4 GB RAM + 5400 RPM HDD) transforms into a silent, snappy, kid-friendly cloud gaming console that never even spins up the internal hard drive.

---

## 1. Verified Hardware Specifications

| Component | Exact Hardware on `80TJ` | PepperAi Impact & Tuning |
| :--- | :--- | :--- |
| **Model** | Lenovo IdeaPad 110-15ACL (`80TJ`) | 15.6" consumer budget laptop (2016–2017) |
| **CPU / APU** | **AMD A6-7310** (*Carrizo-L* / *Mullins*, 4C/4T Puma+ @ 2.0–2.4 GHz, 15W) | Plenty fast for thin-client OS + Wayland UI + encrypted WireGuard/WebRTC transport |
| **Integrated GPU** | **AMD Radeon R4 Graphics** (GCN 2.0 Sea Islands / Mullins, UVD 4.2) | **Hardware H.264 VA-API decode up to 1080p60**. No hardware HEVC/H.265 or AV1 decode -> **force H.264 VA-API** |
| **RAM** | **4 GB DDR3L-1600 MHz** (1× SO-DIMM slot, upgradeable up to 8 GB) | ~512 MB reserved by APU -> **~3.4–3.5 GB usable Linux RAM**. PepperAi enables **1.5 GB zstd `zram`** and caps `tmpfs` at 50% |
| **Internal Storage** | **5400 RPM SATA Mechanical HDD** (Win10 Home 22H2) | **Bypassed 100%** — PepperAi runs completely in RAM from USB/PXE, leaving Windows 10 untouched & eliminating disk thrashing |
| **Wi-Fi + Bluetooth** | **Qualcomm Atheros QCA9377** (`ath10k_pci`, Wi-Fi 5 ac + BT 4.0) **OR** **Realtek RTL8821AE** (`rtl8821ae`, Wi-Fi 5 ac + BT 4.0) | Both drivers + firmware bundled in `os/netboot/pepper-seed/init`! Use 5 GHz Wi-Fi for best cloud gaming latency |
| **Ethernet** | **Realtek RTL8101/8102/8106E** Fast Ethernet (`10/100 Mbps`, `r8169`) | Works in both **iPXE** (`<2 MB` stub) and **Pepper Seed**. 100 Mbps is 3–8× more than needed for 720p/1080p60 H.264 streaming |
| **Display & HDMI** | **15.6" 1366×768 @ 60Hz** glossy TN + **1× Full-Size HDMI** (1080p60) | Stream **720p/768p @ 60fps H.264 (12 Mbps)** on the laptop screen, or **1080p @ 60fps H.264 (20 Mbps)** plugged into a TV over HDMI |
| **Audio & Ports** | Realtek ALC235 (`snd_hda_intel`), 1× USB 3.0, 1× USB 2.0, SD reader, combo jack | Plug Pepper Seed USB into USB 2.0; connect wired controller to USB 3.0 or wireless Xbox/DualSense/Switch controller via BT 4.0 |
| **Battery** | 24 Wh 3-cell (~2–3 hrs) | Recommended plugged into AC adapter (45W/65W 4.0×1.7mm) for living-room / desk console use |

---

## 2. Critical Engineering Rules Baked Into PepperAi for This Machine

1. **Force H.264 VA-API Hardware Decode (Never HEVC / AV1)**:
   - The A6-7310's **UVD 4.2** engine decodes **H.264 (AVC)** in silicon at near-zero CPU usage (`LIBVA_DRIVER_NAME=radeonsi`), but lacks fixed-function HEVC/AV1 silicon.
   - `packages/harness-daemon/src/launcher.rs` automatically detects ≤4 GB RAM thin clients and selects `--codec h264 --fps 60 --hwaccel vaapi` (`--720` @ 12 Mbps on laptop panel, `--1080` @ 20 Mbps on HDMI TV).
2. **Use `radeon` Default (or `amdgpu` Without Disk Hibernation)**:
   - On Mullins/CIK silicon, Linux's `radeon` + Mesa `radeonsi` VA-API works reliably out of the box. Because PepperAi never hibernates to disk, `amdgpu` (`radeon.cik_support=0 amdgpu.cik_support=1`) is also safe if Vulkan is ever needed locally.
3. **Zero HDD Thrashing + `zram` RAM Multiplier**:
   - Windows 10 was paging ~950 pages/sec onto the 5400 RPM HDD.
   - `os/netboot/pepper-seed/init` enables **1.5 GB zstd `zram`** in RAM on boot and caps `/run/pepper` `tmpfs` at 50%, keeping Stage 1 + Console Shell + Moonlight smoothly within 3.4 GB usable RAM.
4. **Eye-Comfort Tip for Kids (PWM Brightness)**:
   - Notebookcheck testing measured **200 Hz PWM flicker** on the `110-15ACL` panel below 90% brightness. Keeping laptop brightness at **95–100%** (or connecting via **HDMI** to a living-room TV) avoids flicker for kids during longer play sessions.

---

## 3. Non-Destructive Boot Setup (Keeps Windows 10 100% Intact)

You do **not** need to erase Windows 10 on the internal HDD to run PepperAi:

1. **Power off** the Lenovo IdeaPad 110 completely.
2. Insert the **Pepper Seed USB** (`~40 MB` FAT32 EFI stub) into the left-side USB port (or plug Ethernet into your router for **iPXE**).
3. Press the recessed **Novo Button** (tiny pinhole on the left side next to the power/HDMI ports) with a paperclip—or tap `F2` / `Fn+F2` on power-on.
4. Choose **BIOS Setup**:
   - Under **Security** -> set **Secure Boot** to `Disabled` (required until Phase 2 signed EFI Shim releases).
   - Under **Boot** -> ensure **USB Boot** is `Enabled` (and **PXE Boot to LAN** if using wired iPXE).
   - Save & Exit (`F10`).
5. Press **Novo Button** -> **Boot Menu** (or `F12`) -> pick your **Pepper Seed USB**!
   - When the USB is plugged in, it boots straight into **PepperAi** in RAM in ~10 seconds.
   - Unplug the USB and reboot anytime to return straight to Windows 10 untouched.

---

## 4. Optional Hardware Upgrades (Zero Requirement, High Value Later)

- **RAM (Optional ~\$15–\$22)**: Replace the single 4 GB stick with one **8 GB DDR3L-1600 MHz (PC3L-12800, 1.35V) 204-pin SO-DIMM** if you want extra headroom for larger local RAM caches.
- **Ethernet vs Wi-Fi**: Plugging an Ethernet cable into the built-in 100 Mbps RJ-45 port eliminates wireless jitter completely for 60fps Windows/Linux GPU cloud gaming.
