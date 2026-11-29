<#
.SYNOPSIS
    UNI Controls - Microsoft Store MSIX Packaging Script
.DESCRIPTION
    Packages the production Tauri desktop executable into a Windows App Package (.msix)
    using MakeAppx.exe from the Windows 10/11 SDK.
    Prepares the application package for submission to Microsoft Partner Center.
.PARAMETER PublisherId
    The Publisher Common Name (e.g., 'CN=12345678-ABCD-EF01-2345-6789ABCDEF01')
    assigned by Microsoft Partner Center. Defaults to the template placeholder.
.PARAMETER PackageName
    The Reserved Package Identity Name from Partner Center. Defaults to 'UNIControls.Desktop'.
.EXAMPLE
    .\scripts\build-msix.ps1 -PublisherId "CN=Your-Publisher-ID" -PackageName "UNIControls.Desktop"
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$PublisherId = "CN=REPLACE_WITH_PARTNER_CENTER_PUBLISHER_ID",

    [Parameter(Mandatory = $false)]
    [string]$PackageName = "UNIControls.Desktop",

    [Parameter(Mandatory = $false)]
    [string]$Version = "0.1.0.0"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "=============================================" -ForegroundColor Cyan
Write-Host " UNI Controls - MSIX Store Packaging Pipeline" -ForegroundColor Cyan
Write-Host "=============================================" -ForegroundColor Cyan

# Locate MakeAppx.exe
$makeappxPaths = @(
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\makeappx.exe",
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.22621.0\x64\makeappx.exe",
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.19041.0\x64\makeappx.exe"
)

$makeappx = $null
foreach ($p in $makeappxPaths) {
    if (Test-Path $p) {
        $makeappx = $p
        break
    }
}

if (-not $makeappx) {
    Write-Error "makeappx.exe not found in Windows SDK."
    exit 1
}

# Verify built binary
$binPath = Join-Path $Root "src-tauri\target\release\uni-controls.exe"
if (-not (Test-Path $binPath)) {
    Write-Host "Building production binary..." -ForegroundColor Yellow
    npm.cmd run build:desktop
}

# Staging layout
$stagingDir = Join-Path $Root "msix\staging"
if (Test-Path $stagingDir) {
    Remove-Item $stagingDir -Recurse -Force
}
New-Item -ItemType Directory -Path (Join-Path $stagingDir "Assets") -Force | Out-Null

Write-Host "Staging application files..." -ForegroundColor Cyan
Copy-Item $binPath (Join-Path $stagingDir "uni-controls.exe") -Force

# Stage icons
$iconsDir = Join-Path $Root "src-tauri\icons"
$assetsDest = Join-Path $stagingDir "Assets"
Copy-Item (Join-Path $iconsDir "StoreLogo.png") (Join-Path $assetsDest "StoreLogo.png") -Force
Copy-Item (Join-Path $iconsDir "Square150x150Logo.png") (Join-Path $assetsDest "Square150x150Logo.png") -Force
Copy-Item (Join-Path $iconsDir "Square44x44Logo.png") (Join-Path $assetsDest "Square44x44Logo.png") -Force
Copy-Item (Join-Path $iconsDir "Square310x310Logo.png") (Join-Path $assetsDest "Square310x310Logo.png") -Force
Copy-Item (Join-Path $iconsDir "Square71x71Logo.png") (Join-Path $assetsDest "Square71x71Logo.png") -Force

# Prepare AppxManifest.xml with given parameters
$manifestTemplate = Join-Path $Root "msix\AppxManifest.xml"
$manifestDest = Join-Path $stagingDir "AppxManifest.xml"
$manifestContent = Get-Content $manifestTemplate -Raw
$manifestContent = $manifestContent -replace 'Publisher="CN=[^"]+"', ("Publisher=""{0}""" -f $PublisherId)
$manifestContent = $manifestContent -replace 'Name="UNIControls\.Desktop"', ("Name=""{0}""" -f $PackageName)
$manifestContent = $manifestContent -replace 'Version="0\.1\.0\.0"', ("Version=""{0}""" -f $Version)
$manifestContent | Set-Content -Path $manifestDest -Encoding utf8

$outputMsix = Join-Path $Root "release\UNI-Controls-Store-0.1.0.msix"

Write-Host "Generating MSIX package with MakeAppx..." -ForegroundColor Cyan
& $makeappx pack /d $stagingDir /p $outputMsix /o /v

if (Test-Path $outputMsix) {
    $size = (Get-Item $outputMsix).Length
    $hash = (Get-FileHash -Path $outputMsix -Algorithm SHA256).Hash
    Write-Host "`nSUCCESS: Generated Microsoft Store MSIX package!" -ForegroundColor Green
    Write-Host "Path:   $outputMsix" -ForegroundColor Cyan
    Write-Host "Size:   $size bytes" -ForegroundColor Cyan
    Write-Host "SHA256: $hash" -ForegroundColor Cyan
    Write-Host "`nReady for upload to Partner Center (https://partner.microsoft.com)." -ForegroundColor Green
} else {
    Write-Error "Failed to generate MSIX package."
}
