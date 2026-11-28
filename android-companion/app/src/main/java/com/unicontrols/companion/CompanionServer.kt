package com.unicontrols.companion

import android.util.Log
import org.json.JSONException
import org.json.JSONObject
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.net.SocketTimeoutException
import java.util.concurrent.atomic.AtomicBoolean

/**
 * UNI Controls Companion TCP Server.
 *
 * Listens strictly on loopback (127.0.0.1:28100) for ADB forwarded connections from
 * the UNI Controls desktop application. Implements Phase 2 handshake protocol.
 */
class CompanionServer(
    private val listener: ServerListener
) {
    companion object {
        const val TAG = "UNIControlsServer"
        const val BIND_HOST = "127.0.0.1"
        const val BIND_PORT = 28100
        const val PROTOCOL_VERSION = 1
        const val COMPANION_VERSION = "0.1.0"
        const val SOCKET_TIMEOUT_MS = 10000
    }

    interface ServerListener {
        fun onServerStarted(host: String, port: Int)
        fun onServerStopped()
        fun onClientConnected(remoteAddress: String)
        fun onClientDisconnected()
        fun onHandshakeCompleted(protocolVersion: Int, companionVersion: String)
        fun onClientActivity()
        fun onError(message: String)
        fun onLogMessage(message: String)
    }

    private var serverSocket: ServerSocket? = null
    private var serverThread: Thread? = null
    private val isRunning = AtomicBoolean(false)

    @Synchronized
    fun start() {
        if (isRunning.get()) {
            listener.onLogMessage("Server is already running on $BIND_HOST:$BIND_PORT")
            return
        }

        isRunning.set(true)
        serverThread = Thread({
            runServerLoop()
        }, "UNIControls-TCPServer").apply {
            isDaemon = true
            start()
        }
    }

    @Synchronized
    fun stop() {
        if (!isRunning.get()) return

        isRunning.set(false)
        try {
            serverSocket?.close()
        } catch (e: Exception) {
            Log.w(TAG, "Error closing server socket: ${e.message}")
        } finally {
            serverSocket = null
        }

        serverThread?.interrupt()
        serverThread = null
        listener.onServerStopped()
        listener.onLogMessage("Server stopped and sockets released.")
    }

    fun isServerRunning(): Boolean = isRunning.get()

    private fun runServerLoop() {
        try {
            val bindAddress = InetAddress.getByName(BIND_HOST)
            val socket = ServerSocket(BIND_PORT, 50, bindAddress)
            serverSocket = socket

            listener.onServerStarted(BIND_HOST, BIND_PORT)
            listener.onLogMessage("Listening exclusively on $BIND_HOST:$BIND_PORT")

            while (isRunning.get() && !socket.isClosed) {
                try {
                    val client = socket.accept()
                    client.soTimeout = SOCKET_TIMEOUT_MS
                    handleClientConnection(client)
                } catch (e: SocketException) {
                    if (!isRunning.get() || socket.isClosed) {
                        break
                    }
                    Log.w(TAG, "SocketException in accept: ${e.message}")
                } catch (e: Exception) {
                    if (isRunning.get()) {
                        listener.onError("Connection accept error: ${e.message}")
                    }
                }
            }
        } catch (e: Exception) {
            if (isRunning.get()) {
                listener.onError("Could not bind server to $BIND_HOST:$BIND_PORT: ${e.message}")
                listener.onLogMessage("Bind failure: ${e.message}")
            }
        } finally {
            isRunning.set(false)
            listener.onServerStopped()
        }
    }

    private fun handleClientConnection(client: Socket) {
        val clientAddress = "${client.inetAddress.hostAddress}:${client.port}"
        listener.onClientConnected(clientAddress)
        listener.onLogMessage("Client connected from $clientAddress")

        var reader: BufferedReader? = null
        var writer: BufferedWriter? = null

        try {
            reader = BufferedReader(InputStreamReader(client.getInputStream(), Charsets.UTF_8))
            writer = BufferedWriter(OutputStreamWriter(client.getOutputStream(), Charsets.UTF_8))

            while (isRunning.get() && client.isConnected && !client.isClosed) {
                val line = try {
                    reader.readLine()
                } catch (e: SocketTimeoutException) {
                    // Normal timeout for idle check
                    continue
                }

                if (line == null) {
                    listener.onLogMessage("Client closed connection cleanly.")
                    break
                }

                val trimmed = line.trim()
                if (trimmed.isEmpty()) continue

                listener.onLogMessage("Received message: $trimmed")
                val response = processMessage(trimmed)
                writer.write(response)
                writer.write("\n")
                writer.flush()
                listener.onLogMessage("Sent response: $response")
            }
        } catch (e: SocketException) {
            Log.i(TAG, "Client socket disconnected: ${e.message}")
            listener.onLogMessage("Client disconnected: ${e.message}")
        } catch (e: Exception) {
            Log.e(TAG, "Error handling client connection", e)
            listener.onError("Client handler error: ${e.message}")
        } finally {
            try { reader?.close() } catch (_: Exception) {}
            try { writer?.close() } catch (_: Exception) {}
            try { client.close() } catch (_: Exception) {}
            listener.onClientDisconnected()
            listener.onLogMessage("Client socket resources released.")
        }
    }

    private fun processMessage(rawJson: String): String {
        return try {
            val json = JSONObject(rawJson)
            val type = json.optString("type", "")
            val protocolVersion = json.optInt("protocolVersion", -1)
            listener.onClientActivity()

            when (type) {
                "hello" -> {
                    if (protocolVersion != PROTOCOL_VERSION) {
                        createErrorResponse(
                            code = "UNSUPPORTED_PROTOCOL",
                            message = "Protocol version $protocolVersion is not supported. Server requires version $PROTOCOL_VERSION."
                        )
                    } else {
                        listener.onHandshakeCompleted(PROTOCOL_VERSION, COMPANION_VERSION)
                        createHelloAckResponse()
                    }
                }
                "input_tap" -> {
                    handleInputTap(json)
                }
                "input_swipe" -> {
                    handleInputSwipe(json)
                }
                "input_drag" -> {
                    handleInputDrag(json)
                }
                "input_long_press" -> {
                    handleInputLongPress(json)
                }
                "get_foreground_app" -> {
                    handleGetForegroundApp()
                }
                "get_status" -> {
                    createHelloAckResponse()
                }
                "set_stream_framerate" -> {
                    val fps = json.optInt("fps", 60)
                    val success = ScreenCaptureService.instance?.updateEncoderParameters(fps) ?: false
                    val response = JSONObject().apply {
                        put("type", "stream_framerate_ack")
                        put("success", success)
                        put("targetFps", ScreenCaptureService.targetFps)
                        put("measuredDisplayFps", ScreenCaptureService.displayRefreshRate)
                    }
                    response.toString()
                }
                "request_keyframe" -> {
                    val success = ScreenCaptureService.instance?.requestSyncFrame() ?: false
                    val response = JSONObject().apply {
                        put("type", "request_keyframe_ack")
                        put("success", success)
                    }
                    response.toString()
                }
                else -> {
                    createErrorResponse(
                        code = "UNKNOWN_MESSAGE_TYPE",
                        message = "Unrecognized message type: '$type'"
                    )
                }
            }
        } catch (e: JSONException) {
            createErrorResponse(
                code = "MALFORMED_JSON",
                message = "Failed to parse JSON message: ${e.message}"
            )
        }
    }

    private fun isScreenCaptureActive(): Boolean {
        if (ScreenCaptureService.isServiceRunning) return true
        return try {
            val bindAddr = InetAddress.getByName(VideoServer.BIND_HOST)
            val testSocket = ServerSocket(VideoServer.BIND_PORT, 1, bindAddr)
            testSocket.close()
            false
        } catch (_: java.net.BindException) {
            // Port 28101 is already bound and actively listening on loopback
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun createHelloAckResponse(): String {
        val capabilities = JSONObject().apply {
            put("screenCapture", isScreenCaptureActive())
            put("inputInjection", InputAccessibilityService.isEnabled())
        }

        val response = JSONObject().apply {
            put("type", "hello_ack")
            put("protocolVersion", PROTOCOL_VERSION)
            put("companionVersion", COMPANION_VERSION)
            put("capabilities", capabilities)
            put("videoPort", VideoServer.BIND_PORT)
        }

        return response.toString()
    }

    private fun handleInputTap(json: JSONObject): String {
        val service = InputAccessibilityService.instance
        if (service == null) {
            return createErrorResponse("ACCESSIBILITY_DISABLED", "Android Accessibility Service is not enabled on phone.")
        }

        val x = json.optDouble("x", -1.0).toFloat()
        val y = json.optDouble("y", -1.0).toFloat()
        val duration = json.optLong("duration", 50)

        if (x !in 0f..1f || y !in 0f..1f) {
            return createErrorResponse("INVALID_COORDINATES", "Coordinates must be normalized between 0.0 and 1.0.")
        }

        val success = service.dispatchTap(x, y, duration)
        return JSONObject().apply {
            put("type", "input_ack")
            put("action", "tap")
            put("success", success)
        }.toString()
    }

    private fun handleInputSwipe(json: JSONObject): String {
        val service = InputAccessibilityService.instance
        if (service == null) {
            return createErrorResponse("ACCESSIBILITY_DISABLED", "Android Accessibility Service is not enabled on phone.")
        }

        val startX = json.optDouble("startX", -1.0).toFloat()
        val startY = json.optDouble("startY", -1.0).toFloat()
        val endX = json.optDouble("endX", -1.0).toFloat()
        val endY = json.optDouble("endY", -1.0).toFloat()
        val duration = json.optLong("duration", 200)

        if (startX !in 0f..1f || startY !in 0f..1f || endX !in 0f..1f || endY !in 0f..1f) {
            return createErrorResponse("INVALID_COORDINATES", "Coordinates must be normalized between 0.0 and 1.0.")
        }

        val success = service.dispatchSwipe(startX, startY, endX, endY, duration)
        return JSONObject().apply {
            put("type", "input_ack")
            put("action", "swipe")
            put("success", success)
        }.toString()
    }

    private fun handleInputDrag(json: JSONObject): String {
        val service = InputAccessibilityService.instance
        if (service == null) {
            return createErrorResponse("ACCESSIBILITY_DISABLED", "Android Accessibility Service is not enabled on phone.")
        }

        val pointsArray = json.optJSONArray("points")
        if (pointsArray == null || pointsArray.length() < 2) {
            return createErrorResponse("INVALID_POINTS", "Drag requires at least 2 points.")
        }

        val pointsList = mutableListOf<Pair<Float, Float>>()
        for (i in 0 until pointsArray.length()) {
            val pt = pointsArray.optJSONObject(i) ?: continue
            val px = pt.optDouble("x", -1.0).toFloat()
            val py = pt.optDouble("y", -1.0).toFloat()
            if (px in 0f..1f && py in 0f..1f) {
                pointsList.add(Pair(px, py))
            }
        }

        val duration = json.optLong("duration", 300)
        val success = service.dispatchDrag(pointsList, duration)
        return JSONObject().apply {
            put("type", "input_ack")
            put("action", "drag")
            put("success", success)
        }.toString()
    }

    private fun handleInputLongPress(json: JSONObject): String {
        val service = InputAccessibilityService.instance
        if (service == null) {
            return createErrorResponse("ACCESSIBILITY_DISABLED", "Android Accessibility Service is not enabled on phone.")
        }

        val x = json.optDouble("x", -1.0).toFloat()
        val y = json.optDouble("y", -1.0).toFloat()
        val duration = json.optLong("duration", 600)

        if (x !in 0f..1f || y !in 0f..1f) {
            return createErrorResponse("INVALID_COORDINATES", "Coordinates must be normalized between 0.0 and 1.0.")
        }

        val success = service.dispatchTap(x, y, duration)
        return JSONObject().apply {
            put("type", "input_ack")
            put("action", "long_press")
            put("success", success)
        }.toString()
    }

    private fun handleGetForegroundApp(): String {
        val pkg = InputAccessibilityService.getForegroundPackage()
        return JSONObject().apply {
            put("type", "foreground_app_ack")
            put("packageName", pkg)
        }.toString()
    }

    private fun createErrorResponse(code: String, message: String): String {
        val response = JSONObject().apply {
            put("type", "error")
            put("code", code)
            put("message", message)
        }
        return response.toString()
    }
}
