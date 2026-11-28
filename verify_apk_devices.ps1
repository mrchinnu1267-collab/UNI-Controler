$adb = "C:\Users\mrchi\AppData\Local\Android\Sdk\platform-tools\adb.exe"
$aapt = "C:\Users\mrchi\AppData\Local\Android\Sdk\build-tools\34.0.0\aapt.exe"
$apk = "C:\Users\mrchi\UNI Controler\uni-controls\android-companion\app\build\outputs\apk\debug\app-debug.apk"

Write-Output "=== 1. VERIFY APK METADATA ==="
& $aapt dump badging $apk | Select-String "package: name="

Write-Output "`n=== 2. ADB DEVICES ==="
& $adb devices -l
