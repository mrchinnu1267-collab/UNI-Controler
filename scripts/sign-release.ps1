<#
.SYNOPSIS
    UNI Controls - Code Signing Script
.DESCRIPTION
    Signs Windows binaries and installers using signtool.exe with SHA-256 and RFC 3161 timestamping.
    Supports signing via:
    1. Local Certificate Store (Cert Thumbprint)
    2. PFX / P12 Certificate file with password (supplied securely via env var or secure prompt)
    3. Azure / Cloud HSM / Hardware token
.EXAMPLE
    .\scripts\sign-release.ps1 -FilePath "release\uni-controls.exe" -Thumbprint "ABC123..."
    .\scripts\sign-release.ps1 -FilePath "release\uni-controls.exe" -PfxPath "cert.pfx"
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath,

    [Parameter(Mandatory = $false)]
    [string]$Thumbprint = $env:UNI_CONTROLS_CERT_THUMBPRINT,

    [Parameter(Mandatory = $false)]
    [string]$PfxPath = $env:UNI_CONTROLS_PFX_PATH,

    [Parameter(Mandatory = $false)]
    [string]$PfxPassword = $env:UNI_CONTROLS_PFX_PASSWORD,

    [Parameter(Mandatory = $false)]
    [string]$TimestampServer = "http://timestamp.digicert.com"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not (Test-Path -Path $FilePath)) {
    Write-Error "Target binary not found: $FilePath"
    exit 1
}

# Locate signtool.exe from Windows SDK
$signtoolPaths = @(
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe",
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.22621.0\x64\signtool.exe",
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.19041.0\x64\signtool.exe"
)

$signtool = $null
foreach ($p in $signtoolPaths) {
    if (Test-Path $p) {
        $signtool = $p
        break
    }
}

if (-not $signtool) {
    $found = Get-Command signtool -ErrorAction SilentlyContinue
    if ($found) { $signtool = $found.Source }
}

if (-not $signtool) {
    Write-Error "signtool.exe was not found. Please install the Windows 10/11 SDK."
    exit 1
}

Write-Host "Using SignTool: $signtool" -ForegroundColor Cyan
Write-Host "Target file: $FilePath" -ForegroundColor Cyan

# Check if signing credentials exist
if ($Thumbprint) {
    Write-Host "Signing using Certificate Thumbprint: $Thumbprint" -ForegroundColor Green
    & $signtool sign /sha1 $Thumbprint /fd sha256 /tr $TimestampServer /td sha256 /d "UNI Controls" /du "https://github.com/mrchinnu1267-collab/UNI-Controler" $FilePath
}
elseif ($PfxPath -and (Test-Path $PfxPath)) {
    Write-Host "Signing using PFX file: $PfxPath" -ForegroundColor Green
    if ($PfxPassword) {
        & $signtool sign /f $PfxPath /p $PfxPassword /fd sha256 /tr $TimestampServer /td sha256 /d "UNI Controls" /du "https://github.com/mrchinnu1267-collab/UNI-Controler" $FilePath
    } else {
        & $signtool sign /f $PfxPath /fd sha256 /tr $TimestampServer /td sha256 /d "UNI Controls" /du "https://github.com/mrchinnu1267-collab/UNI-Controler" $FilePath
    }
}
else {
    Write-Warning "NO CERTIFICATE PROVIDED: Neither UNI_CONTROLS_CERT_THUMBPRINT nor UNI_CONTROLS_PFX_PATH is set."
    Write-Host "Please see SMARTSCREEN_TRUST_ANALYSIS.md for how to obtain an Authenticode certificate or publish to Microsoft Store." -ForegroundColor Yellow
    exit 2
}

# Verify signature
Write-Host "Verifying signature..." -ForegroundColor Cyan
$sig = Get-AuthenticodeSignature -FilePath $FilePath
if ($sig.Status -eq "Valid") {
    Write-Host "SUCCESS: $FilePath is legitimately signed!" -ForegroundColor Green
    $sig | Format-List Status, StatusMessage, SignerCertificate, TimeStamperCertificate
} else {
    Write-Warning "Signature status: $($sig.Status) ($($sig.StatusMessage))"
}
