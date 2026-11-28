$adb = "C:\Users\mrchi\AppData\Local\Android\Sdk\platform-tools\adb.exe"
$serial = "ZA2235ZZRN"

Write-Output "=== LAUNCHING COMPANION APP ==="
& $adb -s $serial shell am start -n com.unicontrols.companion/.MainActivity

Start-Sleep -Seconds 2

Write-Output "`n=== CHECKING IF ACTIVITY IS RUNNING ==="
& $adb -s $serial shell pidof com.unicontrols.companion
