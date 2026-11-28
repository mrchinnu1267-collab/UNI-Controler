# UNI Controls v0.1.0 Release Notes

**Release Date:** November 27, 2026  
**Build:** v0.1.0 (Production Release Candidate)  
**Target Platform:** Windows 10 / Windows 11 (64-bit)  
**Companion Platform:** Android 8.0 (API Level 26) through Android 14+ (API Level 34)

---

## Executive Summary

UNI Controls is a zero-latency, high-performance Android screen mirroring and emulator-style gaming control platform for Windows. Built with a lightweight Rust/Tauri native backend and a modern React/TypeScript presentation layer, UNI Controls lets users mirror, interact with, and play mobile games directly on their PC using a physical keyboard, mouse, or gamepad—without running heavy Android emulators or compromising device security.

---

## Key Highlights & Capabilities

### 1. High-Performance H.264 Screen Mirroring
- **Hardware-Accelerated Pipeline:** Integrates Android's `MediaProjection` and hardware `MediaCodec` H.264 encoder directly with desktop hardware-accelerated video decoding.
- **Ultra-Low Latency:** Achieves sub-60ms glass-to-glass latency over USB and sub-90ms over Wi-Fi.
- **Adaptive Frame Rate:** Dynamically streams at 30–60 FPS with auto-negotiated bitrate (2–8 Mbps).
- **Zero Third-Party Daemon Dependencies:** Operates without scrcpy or unauthorized root utilities.

### 2. Emulator-Style Gaming Studio & Keymapping
- **Comprehensive Gesture Dispatch:** Custom keymappings translate keyboard presses and mouse actions into official Android `AccessibilityService` gestures.
- **Control Types:**
  - **WASD / Directional D-Pad:** Smooth omnidirectional or 8-way directional navigation.
  - **Single & Repeated Tap (Burst):** Customizable click frequency and duration.
  - **Long Press:** Sustained hold actions with configurable millisecond thresholds.
  - **Swipe & Drag:** Directional swipes and multi-point continuous drag gestures.
  - **Free-Look / Camera Aiming:** Mouse-driven camera rotation and crosshair centering.
- **Profile Management:**
  - Preset profiles for FPS, MOBA, Battle Royale, and RPG titles.
  - Custom profiles with per-control coordinate, size, opacity, and keybindings.
  - Automatic game detection linking active Android foreground packages to assigned profiles.

### 3. Dual-Mode Device Connectivity
- **High-Speed USB:** Automatic ADB reverse/forward port management with instant auto-recovery.
- **Wireless ADB:** Seamless untethered gaming over local 2.4 GHz and 5.0 GHz Wi-Fi networks.
- **Zero Dev-SDK Prerequisite:** Includes a self-contained, standalone platform-tools runtime (`adb.exe` and required WinUSB libraries).

### 4. Enterprise-Grade Security & Integrity
- **Non-Root Operation:** Operates entirely within standard Android security boundaries.
- **Explicit User Consent:** Strict enforcement of user permission prompts for Screen Sharing and Accessibility.
- **Strict Network Isolation:** Local control and video sockets bind strictly to loopback (`127.0.0.1`).

---

## Distribution Packages

| Package | Format | File Size | Target Audience |
| :--- | :--- | :--- | :--- |
| **Setup Installer (NSIS)** | `.exe` | ~9.24 MB | Standard Windows desktop users with automatic Start Menu shortcuts |
| **Enterprise Installer (MSI)** | `.msi` | ~10.81 MB | Enterprise deployments, silent installations, and Group Policy distribution |
| **Standalone Portable** | `.zip` / folder | ~4.38 MB | Portable zero-install execution from USB or local directories |
| **Android Companion** | `.apk` | ~5.72 MB | Motorola, Samsung, Pixel, and any Android 8.0+ physical devices |

---

## Verified Device & Hardware Matrix

- **Primary Physical Device:** Motorola moto_g86_power_5G (`ZA2235ZZRN`)
- **Android Version:** Android 14 (API 34)
- **Native Resolution:** 1220 x 2712 px
- **Host OS:** Windows 11 Enterprise / Home x64
- **Interface Ports:**
  - Control Port: `tcp:28100` (Loopback JSON-RPC)
  - Video Stream Port: `tcp:28101` (Loopback H.264 ByteStream)
  - Wireless ADB Port: `tcp:5555`

---

## Known Issues & Notes

1. **First-Time Screen Mirroring Permission:** When initiating screen capture, Android 10+ displays a system privacy prompt ("Start recording or casting?"). The user must tap "Start now" once per session.
2. **Accessibility Service Activation:** Android requires users to enable the UNI Controls Accessibility Service manually under *Settings > Accessibility > Downloaded Apps*. The app provides an in-app shortcut and visual guide.
3. **Wi-Fi Network Isolation:** When using Wireless ADB, both the PC and the Android device must reside on the same subnet without client-to-client isolation enabled on the router.

---

## Installation & Documentation

Comprehensive guides are provided in the release package under `docs/`:
- `INSTALLATION.md` – Step-by-step Windows installation
- `FIRST_TIME_SETUP.md` – Android phone configuration and permissions
- `USB_CONNECTION.md` – High-speed USB configuration
- `WIRELESS_CONNECTION.md` – Untethered Wi-Fi setup
- `SCREEN_MIRRORING.md` – Display tuning and performance optimization
- `GAMING_CONTROLS.md` – Keymapping editor and profile customization
- `TROUBLESHOOTING.md` – Diagnosis and remediation procedures
