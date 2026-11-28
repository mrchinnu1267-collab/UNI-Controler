$ErrorActionPreference = "Stop"
$toolsDir = "C:\Users\mrchi\UNI Controler\uni-controls\.tools"
$gradleDest = Join-Path $toolsDir "gradle-8.7"
$gradleBat = Join-Path $gradleDest "bin\gradle.bat"
$companionDir = "C:\Users\mrchi\UNI Controler\uni-controls\android-companion"

Set-Location $companionDir
$env:JAVA_HOME = Join-Path $toolsDir "jdk-17"
$env:PATH = "$($env:JAVA_HOME)\bin;$env:PATH"

Write-Output "Running Gradle wrapper generation without distribution URL validation..."
& $gradleBat wrapper --gradle-version 8.7 --no-validate-url --no-daemon

Write-Output "Verifying wrapper files..."
Get-ChildItem -Path $companionDir | Select-Object Name
Get-ChildItem -Path (Join-Path $companionDir "gradle\wrapper") | Select-Object Name
