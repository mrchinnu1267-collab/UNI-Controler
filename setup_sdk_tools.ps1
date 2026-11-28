$ErrorActionPreference = "Stop"
$toolsDir = "C:\Users\mrchi\UNI Controler\uni-controls\.tools"
$sdkRoot = "C:\Users\mrchi\AppData\Local\Android\Sdk"
$cmdlineZip = Join-Path $env:TEMP "commandlinetools.zip"
$cmdlineDest = Join-Path $sdkRoot "cmdline-tools\latest"

# 1. Setup cmdline-tools
if (!(Test-Path (Join-Path $cmdlineDest "bin\sdkmanager.bat"))) {
    Write-Output "Extracting commandlinetools to temporary folder..."
    $tempExtract = Join-Path $env:TEMP "cmdline-temp"
    if (Test-Path $tempExtract) { Remove-Item -Path $tempExtract -Recurse -Force }
    Expand-Archive -Path $cmdlineZip -DestinationPath $tempExtract -Force
    
    # Google's zip has 'cmdline-tools' at root
    $innerCmdline = Join-Path $tempExtract "cmdline-tools"
    if (!(Test-Path (Join-Path $sdkRoot "cmdline-tools"))) {
        New-Item -ItemType Directory -Path (Join-Path $sdkRoot "cmdline-tools") -Force | Out-Null
    }
    if (Test-Path $cmdlineDest) { Remove-Item -Path $cmdlineDest -Recurse -Force }
    Move-Item -Path $innerCmdline -Destination $cmdlineDest -Force
    Remove-Item -Path $tempExtract -Recurse -Force
    Write-Output "cmdline-tools;latest installed at: $cmdlineDest"
} else {
    Write-Output "cmdline-tools;latest already present at: $cmdlineDest"
}

# 2. Accept licenses automatically
$licensesDir = Join-Path $sdkRoot "licenses"
if (!(Test-Path $licensesDir)) { New-Item -ItemType Directory -Path $licensesDir -Force | Out-Null }
# Known official Google hashes for android-sdk-license & preview
@'
24333f8a63b1d7f230ae840aa9444e39075798f6
8933bad161af4178b1185d1a37fbf41ea5269c55
d56f5187479451eabf01fb78af6dfcb131a6481e
'@ | Out-File -FilePath (Join-Path $licensesDir "android-sdk-license") -Encoding ascii

@'
84831b9409646a2b3e44447b324367ad9c282170
'@ | Out-File -FilePath (Join-Path $licensesDir "android-sdk-preview-license") -Encoding ascii

# 3. Setup local.properties in android-companion
$localProps = "C:\Users\mrchi\UNI Controler\uni-controls\android-companion\local.properties"
"sdk.dir=C:\\Users\\mrchi\\AppData\\Local\\Android\\Sdk" | Out-File -FilePath $localProps -Encoding utf8
Write-Output "Configured local.properties: sdk.dir=C:\Users\mrchi\AppData\Local\Android\Sdk"
