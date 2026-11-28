$ErrorActionPreference = "Stop"
$toolsDir = "C:\Users\mrchi\UNI Controler\uni-controls\.tools"
$gradleDest = Join-Path $toolsDir "gradle-8.7"
$gradleBat = Join-Path $gradleDest "bin\gradle.bat"
$companionDir = "C:\Users\mrchi\UNI Controler\uni-controls\android-companion"

$env:JAVA_HOME = Join-Path $toolsDir "jdk-17"
$env:PATH = "$($env:JAVA_HOME)\bin;$env:PATH"
$env:ANDROID_HOME = "C:\Users\mrchi\AppData\Local\Android\Sdk"
$env:ANDROID_SDK_ROOT = "C:\Users\mrchi\AppData\Local\Android\Sdk"

Set-Location $companionDir

Write-Output "Building Android Companion APK with MediaProjection & VideoServer..."
& $gradleBat assembleDebug --stacktrace

$apkPath = Join-Path $companionDir "app\build\outputs\apk\debug\app-debug.apk"
if (Test-Path $apkPath) {
    $apk = Get-Item $apkPath
    Write-Output "=== PHASE 3 APK COMPILED SUCCESSFULLY ==="
    Write-Output "APK Path: $($apk.FullName)"
    Write-Output "APK Size: $($apk.Length) bytes"
    Write-Output "Last Modified: $($apk.LastWriteTime)"
} else {
    Write-Error "APK not found."
}
