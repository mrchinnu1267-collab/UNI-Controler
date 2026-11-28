# UNI Controls — Troubleshooting & FAQs

---

### Q1: My phone is plugged in, but UNI Controls shows "No Android device detected".
1. Check that your cable supports data transfer (some cheap cables are charging-only).
2. Check that **USB Debugging** is turned ON in phone Developer Options.
3. Unlock the phone screen. If an authorization prompt appears, check **"Always allow"** and tap **Allow**.
4. In UNI Controls, click **Scan ADB Devices** to refresh.

---

### Q2: Device shows as "Unauthorized".
1. Disconnect the USB cable.
2. Reconnect the cable and immediately unlock the phone.
3. Look for the system dialog **"Allow USB debugging?"** and tap **Allow**.

---

### Q3: Screen Mirroring displays a black canvas or "Connecting to video feed".
1. Ensure the companion app is running on your phone.
2. Tap **Start Screen Share** in the companion app.
3. When the Android system dialog appears, select **Entire screen** and tap **Start now**.
4. In UNI Controls, click **Forward Port 28100 & 28101** on the **My Device** page, then click **Start Mirroring**.

---

### Q4: Keyboard or mouse clicks don't register inside games.
1. Ensure the **UNI Controls Input Service** is enabled in phone **Settings** > **Accessibility**.
2. If the service is enabled but gestures don't dispatch, toggle the accessibility switch OFF and back ON once.
3. Ensure **Game controls** toggle is ON in the Gaming Studio menu bar.

---

### Q5: Wireless Wi-Fi ADB disconnected after unplugging.
1. When Android phones reboot or disconnect from Wi-Fi, Android resets TCP mode.
2. Reconnect the USB cable once.
3. Go to **My Device** > **Wi-Fi Connection**, enter your phone IP, and click **Connect Wi-Fi**.
4. Once connected, you can unplug the USB cable again.
