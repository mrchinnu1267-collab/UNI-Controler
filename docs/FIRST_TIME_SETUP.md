# UNI Controls — First-Time Setup Guide

Follow this guide to connect and configure your Android phone for screen mirroring and gaming controls.

---

## Step 1: Enable Developer Options on Android
1. On your Android phone, open **Settings**.
2. Scroll to the bottom and select **About Phone**.
3. Locate **Build Number** and tap it **7 times** consecutively.
4. You will see a toast notification: *"You are now a developer!"*.

---

## Step 2: Enable USB Debugging
1. In Android **Settings**, go to **System** > **Developer Options** (or search for "Developer Options").
2. Find the **Debugging** section.
3. Turn on the toggle for **USB Debugging**.
4. Confirm any warning prompt by tapping **OK**.

---

## Step 3: Connect via USB & Authorize PC
1. Connect your phone to your PC using a quality USB data cable.
2. Unlock your phone.
3. When the prompt appears: **"Allow USB debugging from this computer?"**:
   - Check the box: **"Always allow from this computer"**.
   - Tap **Allow**.

---

## Step 4: Install & Launch Companion App
1. Open the UNI Controls desktop application.
2. Go to **My Device** from the left navigation bar.
3. Click **Scan ADB Devices**. Your phone model and serial number will appear.
4. Click **Install Companion APK**. UNI Controls will deploy the pre-bundled APK to your device.
5. Click **Launch Companion** to open the app on your phone.
6. Click **Forward Port 28100 & 28101** to open the communication bridge.
7. Click **Test Handshake** to verify status.

---

## Step 5: Grant Android Permissions
The companion application requires two official Android permissions:

### 1. Screen Capture Permission (MediaProjection)
- In the companion app on your phone, tap **Start Screen Share**.
- A system dialog appears: *"Start recording or casting with UNI Controls?"*.
- Select **Entire screen** and tap **Start now**.
- An Android system notification will appear confirming active screen capture.

### 2. Input Injection Permission (Accessibility Service)
- On your phone, go to **Settings** > **Accessibility**.
- Under "Downloaded apps" / "Installed services", find **UNI Controls Input Service**.
- Turn the toggle **ON** and tap **Allow**.

You are now ready to stream and play!
