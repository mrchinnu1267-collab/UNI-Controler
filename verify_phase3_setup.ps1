$adb = "C:\Users\mrchi\AppData\Local\Android\Sdk\platform-tools\adb.exe"
$serial = "ZA2235ZZRN"

Write-Output "=== 1. VERIFY DEVICE AND ACTIVE FORWARDS ==="
& $adb -s $serial devices -l
& $adb -s $serial forward tcp:28100 tcp:28100
& $adb -s $serial forward tcp:28101 tcp:28101
& $adb -s $serial forward --list

Write-Output "`n=== 2. GRANT PERMISSIONS AND LAUNCH COMPANION APP ==="
# Grant notification permission on Android 13+
& $adb -s $serial shell pm grant com.unicontrols.companion android.permission.POST_NOTIFICATIONS
& $adb -s $serial shell am start -n com.unicontrols.companion/.MainActivity

Write-Output "`n=== 3. CHECK MEDIA_PROJECTION SERVICE STATE ==="
& $adb -s $serial shell dumpsys activity services com.unicontrols.companion
