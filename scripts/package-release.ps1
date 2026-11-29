<#
.SYNOPSIS
    UNI Controls - Release Package & Checksum Generator
.DESCRIPTION
    Builds the production release artifacts (portable EXE, NSIS installer, MSI installer),
    calculates SHA-256 checksums, and formats the release directory.
#>

param(
    [switch]$SkipBuild = $false
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "=============================================" -ForegroundColor Cyan
Write-Host " UNI Controls - Packaging & Checksum Pipeline" -ForegroundColor Cyan
Write-Host "=============================================" -ForegroundColor Cyan

if (-not $SkipBuild) {
    Write-Host "1. Building desktop standalone binary..." -ForegroundColor Yellow
    npm.cmd run build:desktop
}

# Verify output directories
$releaseDir = Join-Path $Root "release"
if (-not (Test-Path $releaseDir)) {
    New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
}

$standaloneExe = Join-Path $Root "src-tauri\target\release\uni-controls.exe"
$destExe = Join-Path $releaseDir "uni-controls.exe"

if (Test-Path $standaloneExe) {
    Copy-Item $standaloneExe $destExe -Force
    Write-Host "Copied standalone executable to: $destExe" -ForegroundColor Green
}

# Copy NSIS setup if present
$nsisDir = Join-Path $Root "src-tauri\target\release\bundle\nsis"
if (Test-Path $nsisDir) {
    $setups = @(Get-ChildItem -Path $nsisDir -Filter "*.exe" | Sort-Object LastWriteTime -Descending)
    if ($setups.Count -gt 0) {
        $latestSetup = $setups[0]
        $destSetup = Join-Path $releaseDir "UNI-Controls-Setup-0.1.0.exe"
        Copy-Item $latestSetup.FullName $destSetup -Force
        Write-Host "Copied NSIS installer to: $destSetup" -ForegroundColor Green
    }
}

# Copy MSI if present
$msiDir = Join-Path $Root "src-tauri\target\release\bundle\msi"
if (Test-Path $msiDir) {
    $msis = @(Get-ChildItem -Path $msiDir -Filter "*.msi" | Sort-Object LastWriteTime -Descending)
    if ($msis.Count -gt 0) {
        $latestMsi = $msis[0]
        $destMsi = Join-Path $releaseDir "UNI-Controls-0.1.0-x64.msi"
        Copy-Item $latestMsi.FullName $destMsi -Force
        Write-Host "Copied MSI package to: $destMsi" -ForegroundColor Green
    }
}

# Build Microsoft Store MSIX package
Write-Host "Building Microsoft Store MSIX package..." -ForegroundColor Cyan
& (Join-Path $PSScriptRoot "build-msix.ps1")

# Calculate SHA-256 Checksums
Write-Host "`n2. Calculating SHA-256 Checksums..." -ForegroundColor Yellow
$checksumFile = Join-Path $releaseDir "SHA256SUMS.txt"
$checksumLines = @()

$releaseFiles = Get-ChildItem -Path $releaseDir -File | Where-Object { $_.Name -ne "SHA256SUMS.txt" -and $_.Name -ne "README.md" }

foreach ($f in $releaseFiles) {
    $hash = (Get-FileHash -Path $f.FullName -Algorithm SHA256).Hash
    $sig = Get-AuthenticodeSignature -FilePath $f.FullName
    $sigStatus = $sig.Status
    Write-Host ("  {0,-32} : {1} (Signature: {2})" -f $f.Name, $hash, $sigStatus) -ForegroundColor Cyan
    $checksumLines += ("{0} *{1}" -f $hash, $f.Name)
}

$checksumLines | Set-Content -Path $checksumFile -Encoding utf8
Write-Host "`nChecksum file written to: $checksumFile" -ForegroundColor Green
Write-Host "Release packaging complete." -ForegroundColor Green
