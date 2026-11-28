package com.unicontrols.companion

import android.util.Log
import java.io.DataOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * High-performance binary TCP video streaming server.
 * Binds exclusively to loopback 127.0.0.1:28101.
 * Transmits framed H.264 packets directly to the UNI Controls desktop video receiver.
 */
class VideoServer(
    private val listener: VideoServerListener
) {
    companion object {
        const val TAG = "UNIControlsVideoServer"
        const val BIND_HOST = "127.0.0.1"
        const val BIND_PORT = 28101
        const val MAGIC = 0x554E4956 // "UNIV" in ASCII

        const val PACKET_CONFIG = 1
        const val PACKET_KEYFRAME = 2
        const val PACKET_DELTA = 3
    }

    interface VideoServerListener {
        fun onVideoServerStarted(port: Int)
        fun onVideoServerStopped()
        fun onVideoClientConnected(address: String)
        fun onVideoClientDisconnected()
        fun onVideoServerError(message: String)
    }

    private var serverSocket: ServerSocket? = null
    private var clientSocket: Socket? = null
    private var outputStream: DataOutputStream? = null
    private var acceptThread: Thread? = null
    private val isRunning = AtomicBoolean(false)

    @Synchronized
    fun start() {
        if (isRunning.get()) return

        try {
            val bindAddr = InetAddress.getByName(BIND_HOST)
            serverSocket = ServerSocket(BIND_PORT, 1, bindAddr).apply {
                reuseAddress = true
            }
            isRunning.set(true)
            listener.onVideoServerStarted(BIND_PORT)

            acceptThread = Thread({
                while (isRunning.get()) {
                    try {
                        val socket = serverSocket?.accept() ?: break
                        handleClient(socket)
                    } catch (e: IOException) {
                        if (isRunning.get()) {
                            Log.e(TAG, "Accept error: ${e.message}")
                        }
                    }
                }
            }, "UNIVideoServer-Accept").also { it.start() }

        } catch (e: Exception) {
            Log.e(TAG, "Failed to start VideoServer: ${e.message}", e)
            listener.onVideoServerError("Failed to start video server: ${e.message}")
            stop()
        }
    }

    private var cachedConfigPacket: ByteArray? = null

    fun setCachedConfigPacket(data: ByteArray) {
        synchronized(this) {
            cachedConfigPacket = data
        }
    }

    private fun handleClient(socket: Socket) {
        val configToSend: ByteArray?
        synchronized(this) {
            // Close any existing client to maintain single high-throughput streamer
            try { clientSocket?.close() } catch (_: Exception) {}
            clientSocket = socket.apply {
                tcpNoDelay = true
                sendBufferSize = 512 * 1024
            }
            outputStream = DataOutputStream(java.io.BufferedOutputStream(socket.getOutputStream(), 128 * 1024))
            configToSend = cachedConfigPacket
        }

        // Immediately send cached SPS/PPS config packet so decoder can configure instantly
        if (configToSend != null) {
            try {
                outputStream?.write(configToSend)
                outputStream?.flush()
                Log.i(TAG, "Sent cached SPS/PPS config packet (${configToSend.size} bytes) to newly connected client.")
            } catch (e: Exception) {
                Log.w(TAG, "Failed to send initial config packet: ${e.message}")
            }
        }

        listener.onVideoClientConnected(socket.inetAddress.hostAddress ?: "unknown")
    }

    @Synchronized
    fun sendPacket(packetType: Int, width: Int, height: Int, ptsUs: Long, data: ByteBuffer) {
        val out = outputStream ?: return
        val length = data.remaining()
        if (length == 0) return

        try {
            out.writeInt(MAGIC)
            out.writeByte(packetType)
            out.writeByte(0)
            out.writeByte(0)
            out.writeByte(0)
            out.writeShort(width)
            out.writeShort(height)
            out.writeInt(length)
            out.writeLong(ptsUs)

            if (data.hasArray()) {
                out.write(data.array(), data.arrayOffset() + data.position(), length)
            } else {
                val temp = ByteArray(length)
                val curPos = data.position()
                data.get(temp)
                data.position(curPos)
                out.write(temp, 0, length)
            }
            out.flush()
        } catch (e: Exception) {
            Log.w(TAG, "Error writing video packet (client likely disconnected): ${e.message}")
            closeClient()
        }
    }

    @Synchronized
    private fun closeClient() {
        try { outputStream?.close() } catch (_: Exception) {}
        try { clientSocket?.close() } catch (_: Exception) {}
        outputStream = null
        clientSocket = null
        listener.onVideoClientDisconnected()
    }

    @Synchronized
    fun stop() {
        if (!isRunning.getAndSet(false)) return
        closeClient()
        try { serverSocket?.close() } catch (_: Exception) {}
        serverSocket = null
        acceptThread?.interrupt()
        acceptThread = null
        listener.onVideoServerStopped()
    }

    fun isClientConnected(): Boolean = clientSocket?.isConnected == true && !clientSocket!!.isClosed
}
