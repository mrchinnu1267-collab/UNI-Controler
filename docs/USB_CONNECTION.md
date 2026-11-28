# UNI Controls — USB Connection Guide

USB cable connection is the most reliable, lowest-latency transport for UNI Controls.

---

## Recommended Cable & Port
- Use a high-quality USB 3.0 / USB-C data cable.
- Avoid loose cables or unpowered USB hubs that may disconnect under load.
- Ensure Windows device manager recognizes the phone under **Android Device** > **Android ADB Interface**.

---

## Establishing USB Bridge

1. Connect the phone to the laptop via USB.
2. In UNI Controls, go to **My Device**.
3. Select the **USB Connection** tab.
4. Click **Scan ADB Devices**.
5. Select your phone in the **Detected Devices** list.
6. Click **Forward Port 28100 & 28101**.
7. The bridge status will update to:
   `Active (tcp:28100 & tcp:28101)`

---

## Port Allocation Details

| Port | Protocol | Purpose |
| :--- | :--- | :--- |
| **tcp:28100** | JSON-RPC over TCP | Companion handshake, gesture dispatch, foreground app query |
| **tcp:28101** | Raw H.264 video feed | Low-latency MediaCodec video stream (`UNIV` packet framing) |

---

## Disconnecting & Safe Unplugging
1. In UNI Controls, click **Stop Port Forward** or **Disconnect Device**.
2. Tap **Stop Screen Share** on the phone companion app.
3. Unplug the USB cable.
