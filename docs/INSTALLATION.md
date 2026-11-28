# UNI Controls — Installation Guide

## Package Options

UNI Controls v0.1.0 provides three deployment options:

### 1. NSIS Setup Installer (Recommended for General Users)
- **File:** `uni-controls_0.1.0_x64-setup.exe`
- **Installation path:** `%LOCALAPPDATA%\Programs\uni-controls\`
- **Privileges required:** Standard user (No Administrator elevation needed)
- **Features:** Automatically creates Start Menu shortcuts and Desktop icon. Includes uninstaller in Windows "Installed apps" settings.

#### Installation Steps:
1. Double-click `uni-controls_0.1.0_x64-setup.exe`.
2. Follow the setup wizard prompt to choose your install directory.
3. Click **Install**.
4. Launch UNI Controls directly from the completion screen or Desktop icon.

---

### 2. Windows MSI Installer (Recommended for System Administrators)
- **File:** `uni-controls_0.1.0_x64_en-US.msi`
- **Installation path:** `C:\Program Files\uni-controls\`
- **Privileges required:** Standard or Administrator (supports silent installation)
- **Silent install command:**
  ```cmd
  msiexec /i uni-controls_0.1.0_x64_en-US.msi /qn
  ```

---

### 3. Portable Standalone Executable (Zero-Install)
- **Directory:** `Standalone/`
- **Binary:** `uni-controls.exe`
- **Requirements:** Keep the `resources/` folder adjacent to `uni-controls.exe`.
- **Usage:** Simply copy the `Standalone` folder to any local directory or USB drive and run `uni-controls.exe`.

---

## Verifying Integrity
All release artifacts include cryptographic SHA-256 hashes in `SHA256SUMS.txt`.
To verify in PowerShell:
```powershell
Get-FileHash -Algorithm SHA256 uni-controls_0.1.0_x64-setup.exe
```
Compare the output against the hash in `SHA256SUMS.txt`.
