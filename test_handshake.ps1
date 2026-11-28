$adb = "C:\Users\mrchi\AppData\Local\Android\Sdk\platform-tools\adb.exe"
$serial = "ZA2235ZZRN"

Write-Output "=== 1. ESTABLISH ADB FORWARDING ==="
& $adb -s $serial forward tcp:28100 tcp:28100
Write-Output "Forwarding rules:"
& $adb -s $serial forward --list

Write-Output "`n=== 2. CHECK COMPANION LOGS ==="
& $adb -s $serial logcat -d -s "CompanionServer" "UNICompanion"

Write-Output "`n=== 3. TEST DESKTOP TCP HANDSHAKE ==="
$client = New-Object System.Net.Sockets.TcpClient
try {
    $client.ReceiveTimeout = 5000
    $client.SendTimeout = 5000
    Write-Output "Connecting to 127.0.0.1:28100..."
    $client.Connect("127.0.0.1", 28100)
    $stream = $client.GetStream()
    $writer = New-Object System.IO.StreamWriter($stream, [System.Text.Encoding]::UTF8)
    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
    
    $handshake = '{"type":"hello","protocolVersion":1}'
    Write-Output "Sending: $handshake"
    $writer.WriteLine($handshake)
    $writer.Flush()
    
    $response = $reader.ReadLine()
    Write-Output "Received: $response"
    
    if ($response -match '"type":"hello_ack"') {
        Write-Output "HANDSHAKE_VERIFICATION_SUCCESSFUL"
    } else {
        Write-Output "HANDSHAKE_UNEXPECTED_RESPONSE"
    }
} catch {
    Write-Output "HANDSHAKE_FAILED: $_"
} finally {
    if ($client.Connected) {
        $client.Close()
    }
}
