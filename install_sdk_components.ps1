$ErrorActionPreference = "Stop"
$toolsDir = "C:\Users\mrchi\UNI Controler\uni-controls\.tools"
$jdk17 = Join-Path $toolsDir "jdk-17"
$sdkRoot = "C:\Users\mrchi\AppData\Local\Android\Sdk"
$sdkmanager = Join-Path $sdkRoot "cmdline-tools\latest\bin\sdkmanager.bat"

$env:JAVA_HOME = $jdk17
$env:PATH = "$jdk17\bin;$env:PATH"

Write-Output "Installing platforms;android-34 and build-tools;34.0.0 via sdkmanager..."
& $sdkmanager --sdk_root=$sdkRoot "platforms;android-34" "build-tools;34.0.0"

Write-Output "Verifying installed SDK components..."
Get-ChildItem -Path "$sdkRoot\platforms" | Select-Object Name
Get-ChildItem -Path "$sdkRoot\build-tools" | Select-Object Name
