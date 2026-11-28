$ErrorActionPreference = "Stop"
$toolsDir = "C:\Users\mrchi\UNI Controler\uni-controls\.tools"
if (!(Test-Path $toolsDir)) {
    New-Item -ItemType Directory -Path $toolsDir -Force | Out-Null
}

$jdkZip = Join-Path $env:TEMP "microsoft-jdk-17.zip"
$jdkDest = Join-Path $toolsDir "jdk-17"

if (!(Test-Path (Join-Path $jdkDest "bin\java.exe"))) {
    Write-Output "Extracting JDK 17 to workspace .tools directory..."
    Expand-Archive -Path $jdkZip -DestinationPath $toolsDir -Force
    $extracted = Get-ChildItem -Path $toolsDir -Directory | Where-Object { $_.Name -like "jdk-17*" -and $_.FullName -ne $jdkDest } | Select-Object -First 1
    if ($extracted) {
        Rename-Item -Path $extracted.FullName -NewName "jdk-17"
    }
}

$javaExe = Join-Path $jdkDest "bin\java.exe"
if (Test-Path $javaExe) {
    & $javaExe -version
    Write-Output "JDK 17 successfully verified at: $jdkDest"
} else {
    Write-Error "JDK 17 binary not found at $javaExe"
}
