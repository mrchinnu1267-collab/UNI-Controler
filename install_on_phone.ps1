$adb = "C:\Users\mrchi\AppData\Local\Android\Sdk\platform-tools\adb.exe"
$serial = "ZA2235ZZRN"
$apk = "C:\Users\mrchi\UNI Controler\uni-controls\android-companion\app\build\outputs\apk\debug\app-debug.apk"

Write-Output "=== INSTALLING COMPANION APK ==="
& $adb -s $serial install -r $apk

Write-Output "`n=== VERIFYING PACKAGE ON DEVICE ==="
& $adb -s $serial shell pm list packages com.unicontrols.companion
