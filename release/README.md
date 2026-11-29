# UNI Controls — Official Release Distribution (v0.1.0)

High-Performance Android Control Platform for Windows PC.

## Release Artifacts

All binaries and distribution packages are located in this directory:

| Filename | Format | Target | Description |
| :--- | :--- | :--- | :--- |
| `UNI-Controls-Setup-0.1.0.exe` | NSIS Executable Installer | Windows 10/11 (x64) | Standard per-user desktop setup wizard with desktop shortcut and uninstaller |
| `UNI-Controls-0.1.0-x64.msi` | Microsoft Installer (WiX) | Windows 10/11 (x64) | Enterprise-ready MSI package suitable for silent or group policy deployment |
| `uni-controls.exe` | Portable Executable | Windows 10/11 (x64) | Standalone portable executable (runs without installation) |
| `SHA256SUMS.txt` | Checksum Manifest | Text | Cryptographic SHA-256 integrity digests for all release files |

---

## Verifying Release Integrity (SHA-256)

To verify the integrity of downloaded files on Windows using PowerShell:

```powershell
Get-FileHash -Path "UNI-Controls-Setup-0.1.0.exe" -Algorithm SHA256
```

Compare the output hash against `SHA256SUMS.txt`.

---

## Windows SmartScreen Notice & Code Signing Status

Because UNI Controls is distributed as an independent release:
- **Current Signature Status:** `NotSigned` (Unsigned binary).
- **Windows Defender SmartScreen Behavior:** Windows displays *"Windows protected your PC: Microsoft Defender SmartScreen prevented an unrecognized app from starting."*

### How to Run:
1. Click **More info**.
2. Click **Run anyway**.

### Publisher Trust Roadmap:
For the full evaluation of code-signing options (including Certum Open Source / Cloud HSM and Microsoft Store MSIX distribution at ₹0 developer fee in India), please refer to:
- [`SMARTSCREEN_TRUST_ANALYSIS.md`](../SMARTSCREEN_TRUST_ANALYSIS.md)
- [`scripts/sign-release.ps1`](../scripts/sign-release.ps1)
