$ErrorActionPreference = "Stop"
$toolsDir = "C:\Users\mrchi\UNI Controler\uni-controls\.tools"
$gradleZip = Join-Path $env:TEMP "gradle-8.7-bin.zip"
$gradleDest = Join-Path $toolsDir "gradle-8.7"

if (!(Test-Path (Join-Path $gradleDest "bin\gradle.bat"))) {
    Write-Output "Extracting Gradle 8.7 to workspace .tools directory..."
    Expand-Archive -Path $gradleZip -DestinationPath $toolsDir -Force
}

$gradleBat = Join-Path $gradleDest "bin\gradle.bat"
if (Test-Path $gradleBat) {
    Write-Output "Gradle 8.7 verified at: $gradleDest"
    # Generate Gradle wrapper inside android-companion
    $companionDir = "C:\Users\mrchi\UNI Controler\uni-controls\android-companion"
    Set-Location $companionDir
    $env:JAVA_HOME = Join-Path $toolsDir "jdk-17"
    $env:PATH = "$($env:JAVA_HOME)\bin;$env:PATH"
    Write-Output "Generating Gradle wrapper inside android-companion..."
    & $gradleBat wrapper --gradle-version 8.7
    Write-Output "Gradle wrapper generated successfully."
} else {
    Write-Error "Gradle 8.7 binary not found."
}
