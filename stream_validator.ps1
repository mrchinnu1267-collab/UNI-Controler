$client = New-Object System.Net.Sockets.TcpClient
try {
    $client.ReceiveTimeout = 6000
    $client.NoDelay = $true
    Write-Output "Connecting to 127.0.0.1:28101..."
    $client.Connect("127.0.0.1", 28101)
    $stream = $client.GetStream()
    
    $header = New-Object byte[] 24
    $totalRead = 0
    while ($totalRead -lt 24) {
        $r = $stream.Read($header, $totalRead, 24 - $totalRead)
        if ($r -le 0) { break }
        $totalRead += $r
    }
    
    Write-Output "Received header: $totalRead bytes"
    if ($totalRead -eq 24) {
        $pktType = $header[4]
        $width = ([int]$header[8] -shl 8) -bor [int]$header[9]
        $height = ([int]$header[10] -shl 8) -bor [int]$header[11]
        $len = ([int]$header[12] -shl 24) -bor ([int]$header[13] -shl 16) -bor ([int]$header[14] -shl 8) -bor [int]$header[15]
        Write-Output "H.264 Frame Packet Type: $pktType"
        Write-Output "Resolution: ${width}x${height}"
        Write-Output "H.264 Payload Size: $len bytes"
        
        if ($len -gt 0) {
            $payload = New-Object byte[] $len
            $pRead = 0
            while ($pRead -lt $len) {
                $pr = $stream.Read($payload, $pRead, $len - $pRead)
                if ($pr -le 0) { break }
                $pRead += $pr
            }
            Write-Output "Successfully read $pRead bytes of live encoded H.264 frame data!"
            Write-Output "First 4 NAL start bytes: " + [System.BitConverter]::ToString($payload[0..3])
        }
    }
} catch {
    Write-Error "Test error: $_"
} finally {
    $client.Close()
}
