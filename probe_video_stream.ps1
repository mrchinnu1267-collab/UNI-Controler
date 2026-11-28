$client = New-Object System.Net.Sockets.TcpClient
try {
    $client.ReceiveTimeout = 4000
    $client.Connect("127.0.0.1", 28101)
    $stream = $client.GetStream()
    $header = New-Object byte[] 24
    $read = $stream.Read($header, 0, 24)
    Write-Output "Successfully read $read bytes header from VideoServer tcp:28101"
    
    $magic = [System.BitConverter]::ToUInt32($header, 0)
    $pktType = $header[4]
    
    # Big-endian unpack
    $width = ([int]$header[8] -shl 8) -bor [int]$header[9]
    $height = ([int]$header[10] -shl 8) -bor [int]$header[11]
    $len = ([int]$header[12] -shl 24) -bor ([int]$header[13] -shl 16) -bor ([int]$header[14] -shl 8) -bor [int]$header[15]
    
    Write-Output "Packet type: $pktType"
    Write-Output "Dimensions: ${width}x${height}"
    Write-Output "Payload length: $len bytes"
    
    if ($len -gt 0) {
        $payload = New-Object byte[] $len
        $pRead = $stream.Read($payload, 0, $len)
        Write-Output "Successfully read $pRead bytes of live H.264 video payload!"
    }
} catch {
    Write-Error "Video stream test failed: $_"
} finally {
    $client.Close()
}
