# UNI Controls — Microsoft Store (MSIX) Submission Guide

This guide details how to publish UNI Controls to the Microsoft Store as a packaged Win32 Desktop application (MSIX) for **₹0 (Free)** individual developer onboarding in India, achieving **zero SmartScreen warnings**.

---

## 1. Prerequisites & Account Setup

1. **Register as an Individual Developer:**
   - URL: **[https://storedeveloper.microsoft.com](https://storedeveloper.microsoft.com)**
   - Type: Select **Individual developer (free)**.
   - Verification: Identity verification using a government-issued photo ID (Aadhaar/PAN/Passport) and a webcam selfie check.
   - Cost: **₹0 / Free** (Microsoft eliminated the $19 onboarding fee).

2. **Reserve Your App Name:**
   - In Microsoft Partner Center, select **Apps and games** -> **New product**.
   - Reserve name: `UNI Controls` (or an alternative if already taken).
   - Once reserved, navigate to **Product management** -> **Product Identity**.
   - Note down:
     - `Package/Identity/Name` (e.g., `12345YourName.UNIControls`)
     - `Package/Identity/Publisher` (e.g., `CN=ABCDEF01-2345-6789-ABCD-EF0123456789`)
     - `Package/Properties/PublisherDisplayName`

---

## 2. Generate the Production Store MSIX Package

Run the automated MSIX packaging script with your official Partner Center credentials:

```powershell
powershell.exe -ExecutionPolicy Bypass -File scripts\build-msix.ps1 `
  -PublisherId "CN=YOUR-PARTNER-CENTER-PUBLISHER-ID" `
  -PackageName "YOUR-RESERVED-PACKAGE-NAME" `
  -Version "0.1.0.0"
```

The script will generate:
`release\UNI-Controls-Store-0.1.0.msix`

---

## 3. Store Submission Workflow

1. In Partner Center, open your app's submission draft.
2. **Packages:** Upload `release\UNI-Controls-Store-0.1.0.msix`.
3. **Store Listing:**
   - Title: `UNI Controls`
   - Short description: `High-Performance Android Control Platform for Windows PC.`
   - Keywords: `Android mirror`, `mobile gaming`, `keyboard mouse mapper`, `ADB control`
   - Icons & Screenshots: Use icons from `src-tauri/icons/` and UI captures.
4. **App Capabilities & Certification Notes:**
   - Under capabilities, `runFullTrust` is declared because UNI Controls is a native desktop bridge that communicates with Android devices over USB ADB (`adb.exe` sockets).
   - Certification Note: *"UNI Controls communicates with connected physical Android smartphones via standard ADB USB port forwarding (localhost TCP 28100) to provide low-latency screen mirroring and input mapping."*
5. **Pricing & Availability:** Select Free, all markets.
6. Click **Submit to the Store**.

---

## 4. Why Microsoft Store Eliminates SmartScreen Warnings

- **Automatic Microsoft Root Signing:** Microsoft re-signs accepted store packages with Microsoft's official Windows Store certificate.
- **Operating System Integration:** Windows 10 and 11 trust Microsoft Store packages natively out-of-the-box.
- **Automatic Background Updates:** App updates are automatically streamed to users through the Microsoft Store client without triggering browser download warnings.
