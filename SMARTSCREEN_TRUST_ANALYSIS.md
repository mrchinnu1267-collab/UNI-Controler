# UNI Controls — Windows SmartScreen & Code Signing Technical Analysis

## 1. Executive Summary & Root Cause

When users download `uni-controls.exe` and attempt to launch it on a clean Windows machine, Microsoft Defender displays:
> **"Windows protected your PC: Microsoft Defender SmartScreen prevented an unrecognized app from starting."**

### Why this happens:
1. **Unsigned PE Binary:** Inspection via PowerShell `Get-AuthenticodeSignature` confirmed:
   - `Status: NotSigned`
   - `SignatureType: None`
   - `SignerCertificate: None`
2. **Mark-of-the-Web (MOTW):** When any browser or download manager downloads an executable, Windows automatically adds an NTFS Alternate Data Stream (`:Zone.Identifier`, ZoneId=3 for Internet).
3. **Absence of Microsoft Cloud Reputation:** SmartScreen calculates a cryptographic hash (SHA-256) of the downloaded executable and cross-checks Microsoft's cloud reputation telemetry. Unsigned binaries with zero global download volume or unrecognized digital signatures automatically trigger the untrusted application warning.

---

## 2. Code-Signing Options & Comparison Matrix

| Mechanism | Cost / Barrier | Initial SmartScreen Warning | Identity Verification | Suitability for UNI Controls |
| :--- | :--- | :--- | :--- | :--- |
| **No Digital Signature (Current)** | Free | **Guaranteed warning** on all new machines | None | Not suitable for public distribution |
| **Standard OV Certificate** (Certum, Sectigo) | ~$200 – $400 / yr | **Warning persists** until reputation is built | Organization / Individual identity verification | Good baseline, but requires hundreds of downloads before warning clears |
| **EV Certificate (Extended Validation)** | ~$400 – $700 / yr + Hardware Token (YubiKey/HSM) | **Significantly reduced or instant trust** | Strict business verification & hardware security | Traditional enterprise gold standard |
| **Microsoft Trusted Signing** (formerly Azure Code Signing) | Pay-as-you-go (~$10/mo) | **Fast reputation accumulation**, cloud-backed HSM | Managed identity via Azure subscription | Highly recommended modern cloud approach |
| **Microsoft Store Distribution** (MSIX / Store Submission) | $19 one-time Microsoft Partner fee | **Zero SmartScreen warnings** (trusted by OS store pipeline) | Developer account check | Best user experience for consumer gamers |

---

## 3. Trusted Timestamping

When signing executables with Authenticode, **trusted RFC 3161 timestamping** is mandatory:
- Without a timestamp: Once the certificate expires, Windows treats the binary signature as invalid or expired.
- With an RFC 3161 timestamp: The signature remains valid indefinitely, even after the certificate itself expires, because the timestamp counter-signature cryptographically proves the binary was signed during the certificate's validity window.

### Standard Public RFC 3161 Timestamp Authorities:
- DigiCert: `http://timestamp.digicert.com`
- Sectigo: `http://timestamp.sectigo.com`

---

## 4. How to Sign `uni-controls.exe`

### Using `signtool.exe` (Windows SDK):
```powershell
signtool.exe sign `
  /tr http://timestamp.digicert.com `
  /td sha256 `
  /fd sha256 `
  /f "path\to\your_certificate.pfx" `
  /p "YourCertificatePassword" `
  "release\uni-controls.exe"
```

### Tauri Native Bundler Configuration (`src-tauri/tauri.conf.json`):
Tauri supports automatic signing during `tauri build` via WiX/NSIS packaging configuration:
```json
{
  "bundle": {
    "windows": {
      "certificateThumbprint": "YOUR_CERTIFICATE_THUMBPRINT",
      "timestampUrl": "http://timestamp.digicert.com",
      "digestAlgorithm": "sha256"
    }
  }
}
```

---

## 5. Realistic Reputation Building Roadmap

1. **Short Term (Immediate / Free):**
   - Provide clear user instructions for the one-time Windows bypass:
     `More info` -> `Run anyway`.
   - Distribute the application packaged inside an installer or publish release SHA-256 checksums on GitHub.
2. **Medium Term (Recommended):**
   - Enroll in **Microsoft Trusted Signing** or purchase a code-signing certificate from an authorized CA.
   - Sign all release binaries with SHA-256 Authenticode and DigiCert timestamping.
3. **Long Term (Zero Friction):**
   - Package as an MSIX / Store app and publish to the **Microsoft Store**.
