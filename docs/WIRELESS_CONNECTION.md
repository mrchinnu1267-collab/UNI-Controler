# UNI Controls — Wireless Connection Guide (ADB over Wi-Fi)

UNI Controls supports wireless operation using Android's native TCP/IP ADB transport.

---

## Prerequisites
- The Android phone and the Windows PC must be connected to the **same Wi-Fi network**.
- Wi-Fi network isolation (AP Client Isolation) must be disabled on your router.
- Initial pairing requires connecting via USB once to enable TCP mode.

---

## Step-by-Step Wireless Setup

### Step 1: Initial Port Setup (Via USB)
1. Connect the phone via USB cable once.
2. In UNI Controls, go to **My Device** > **Wi-Fi Connection**.
3. Note your phone's Wi-Fi IP address in phone **Settings** > **About Phone** > **Status information** > **IP address** (e.g. `192.168.0.111`).

### Step 2: Connect Wirelessly
1. In the **Wireless Pairing** panel, enter your phone's IP address and port `5555`:
   `192.168.0.111:5555`
2. Click **Connect Wi-Fi**.
3. The status will display: `✓ Successfully connected to wireless device at 192.168.0.111:5555`.
4. Click **Scan ADB Devices**. The device will now appear in the list with its IP serial `192.168.0.111:5555`.
5. **You can now safely unplug the USB cable!**

### Step 3: Establish Wireless Port Forwarding
1. Select the wireless device `192.168.0.111:5555`.
2. Click **Forward Port 28100 & 28101**.
3. Click **Test Handshake** to confirm wireless transport is operational.

---

## Wireless Performance Characteristics
- Measured handshake latency: **~45 ms**
- Measured input roundtrip latency: **~88 ms**
- Measured video throughput: **~40 FPS at 2.0 Mbps**
