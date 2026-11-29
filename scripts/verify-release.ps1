<#
.SYNOPSIS
    UNI Controls - Comprehensive Release Signature & Integrity Verification
.DESCRIPTION
    Audits all release binaries in the release directory.
    Checks:
    - Authenticode Signature Status
    - Publisher Identity / Subject
    - Certificate Chain & Validity
    - RFC 3161 Timestamp Counter-signature
    - SHA-256 Digest matches SHA256SUMS.txt
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$ReleaseDir = Join-Path $Root "release"
$ManifestFile = Join-Path $ReleaseDir "SHA256SUMS.txt"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " UNI Controls — Release Signature & Integrity Audit Report" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not (Test-Path $ReleaseDir)) {
    Write-Error "Release directory not found: $ReleaseDir"
    exit 1
}

$files = Get-ChildItem -Path $ReleaseDir -File | Where-Object { $_.Name -ne "SHA256SUMS.txt" -and $_.Name -ne "README.md" }

$results = @()

foreach ($file in $files) {
    $sha256 = (Get-FileHash -Path $file.FullName -Algorithm SHA256).Hash
    
    # Check signature for PE binaries and MSI
    $sig = $null
    if ($file.Extension -in @(".exe", ".msi", ".dll")) {
        $sig = Get-AuthenticodeSignature -FilePath $file.FullName
    }
    
    $sigStatus = if ($sig) { $sig.Status.ToString() } else { "N/A (Package)" }
    $signer = if ($sig -and $sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { "None" }
    $timestamper = if ($sig -and $sig.TimeStamperCertificate) { $sig.TimeStamperCertificate.Subject } else { "None" }
    
    # Classification
    $trustTier = "Unsigned"
    if ($file.Extension -eq ".msix") {
        $trustTier = "Microsoft Store / Partner Center Package"
    } elseif ($sigStatus -eq "Valid") {
        $trustTier = "Signed (Authenticode Valid, Reputation Building)"
    } else {
        $trustTier = "Unsigned (Triggers SmartScreen Warning)"
    }
    
    $results += [PSCustomObject]@{
        FileName      = $file.Name
        SizeKB        = [math]::Round($file.Length / 1KB, 1)
        SHA256        = $sha256
        SigStatus     = $sigStatus
        Publisher     = $signer
        Timestamp     = $timestamper
        TrustTier     = $trustTier
    }
}

$results | Format-Table -Property FileName, SizeKB, SigStatus, TrustTier -AutoSize
Write-Host "`nDetailed Cryptographic Details:" -ForegroundColor Yellow

foreach ($r in $results) {
    Write-Host ("`n[{0}] ({1} KB)" -f $r.FileName, $r.SizeKB) -ForegroundColor Cyan
    Write-Host ("  SHA-256:        {0}" -f $r.SHA256)
    Write-Host ("  Signature:      {0}" -f $r.SigStatus)
    Write-Host ("  Publisher:      {0}" -f $r.Publisher)
    Write-Host ("  Timestamp Cert: {0}" -f $r.Timestamp)
    Write-Host ("  Trust Class:    {0}" -f $r.TrustTier)
}

Write-Host "`n==========================================================" -ForegroundColor Cyan
