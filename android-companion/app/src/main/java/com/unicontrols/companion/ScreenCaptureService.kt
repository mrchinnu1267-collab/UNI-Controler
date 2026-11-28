package com.unicontrols.companion

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder
import android.util.Log
import android.view.Surface
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import java.io.IOException
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Foreground Service for Android MediaProjection Screen Capture and H.264 Hardware Encoding.
 */
class ScreenCaptureService : Service(), VideoServer.VideoServerListener {

    companion object {
        const val TAG = "ScreenCaptureService"
        const val NOTIFICATION_CHANNEL_ID = "uni_controls_screen_capture"
        const val NOTIFICATION_ID = 28101

        const val ACTION_START = "com.unicontrols.companion.ACTION_START"
        const val ACTION_STOP = "com.unicontrols.companion.ACTION_STOP"
        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"

        var isServiceRunning = false
            private set
        var instance: ScreenCaptureService? = null
            private set
        var targetFps: Int = 60
            private set
        var displayRefreshRate: Float = 60f
            private set
    }

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var mediaCodec: MediaCodec? = null
    private var inputSurface: Surface? = null
    private var videoServer: VideoServer? = null

    private var captureThread: Thread? = null
    private val isCapturing = AtomicBoolean(false)

    private var videoWidth = 720
    private var videoHeight = 1280
    private var screenDensity = 320
    private var wakeLock: android.os.PowerManager.WakeLock? = null
    private var cachedSpsPps: ByteArray? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        videoServer = VideoServer(this)
        videoServer?.start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: return START_NOT_STICKY

        when (action) {
            ACTION_START -> {
                val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0)
                val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(EXTRA_RESULT_DATA)
                }

                if (resultCode != 0 && resultData != null) {
                    startForegroundServiceWithNotification()
                    startCapture(resultCode, resultData)
                    isServiceRunning = true
                } else {
                    Log.e(TAG, "Missing MediaProjection permission tokens")
                    stopSelf()
                }
            }
            ACTION_STOP -> {
                stopCapture()
                stopSelf()
            }
        }

        return START_NOT_STICKY
    }

    private fun startForegroundServiceWithNotification() {
        createNotificationChannel()

        val notification: Notification = NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setContentTitle("UNI Controls Screen Mirroring")
            .setContentText("Capturing and streaming Android screen to PC...")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                NOTIFICATION_CHANNEL_ID,
                "Screen Mirroring Service",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Notification displayed while mirroring screen to UNI Controls"
            }
            val manager = getSystemService(NotificationManager::class.java)
            manager?.createNotificationChannel(channel)
        }
    }

    private fun calculateTargetDimensions() {
        val windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val display = windowManager.defaultDisplay
        val size = Point()
        display.getRealSize(size)

        screenDensity = resources.displayMetrics.densityDpi
        displayRefreshRate = display.refreshRate
        Log.i(TAG, "Hardware display refresh rate: " + displayRefreshRate + " Hz")

        val rawWidth = size.x
        val rawHeight = size.y

        // Standard 720p scaling preserving aspect ratio
        val maxDim = 1280
        if (rawWidth > rawHeight) {
            // Landscape
            videoHeight = 720
            videoWidth = ((rawWidth.toFloat() / rawHeight.toFloat()) * videoHeight).toInt()
        } else {
            // Portrait
            videoWidth = 720
            videoHeight = ((rawHeight.toFloat() / rawWidth.toFloat()) * videoWidth).toInt()
        }

        // Align dimensions to 16 for hardware encoder compatibility
        videoWidth = (videoWidth + 15) / 16 * 16
        videoHeight = (videoHeight + 15) / 16 * 16

        Log.i(TAG, "Screen capture dimensions set to: ${videoWidth}x${videoHeight} (density=$screenDensity)")
    }

    private fun startCapture(resultCode: Int, resultData: Intent) {
        if (isCapturing.get()) return

        calculateTargetDimensions()

        try {
            val mpManager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            mediaProjection = mpManager.getMediaProjection(resultCode, resultData).apply {
                registerCallback(object : MediaProjection.Callback() {
                    override fun onStop() {
                        Log.w(TAG, "MediaProjection stopped by system")
                        stopCapture()
                        stopSelf()
                    }
                }, null)
            }

            setupEncoder()

            virtualDisplay = mediaProjection?.createVirtualDisplay(
                "UNIControls-Mirror",
                videoWidth,
                videoHeight,
                screenDensity,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                inputSurface,
                null,
                null
            )

            isCapturing.set(true)
            try {
                val pm = getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager
                wakeLock = pm?.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "UNIControls:MirrorWakeLock")
                wakeLock?.acquire(8 * 60 * 60 * 1000L) // 8 hours max
            } catch (wErr: Exception) {
                Log.w(TAG, "Could not acquire WakeLock: ${wErr.message}")
            }
            startEncodingLoop()

        } catch (e: Exception) {
            Log.e(TAG, "Error starting screen capture: ${e.message}", e)
            stopCapture()
            stopSelf()
        }
    }

    private fun setupEncoder() {
        val mime = MediaFormat.MIMETYPE_VIDEO_AVC
        val initialBitrate = when {
            targetFps >= 120 -> 10_000_000
            targetFps >= 90 -> 8_000_000
            targetFps >= 60 -> 6_000_000
            else -> 4_000_000
        }
        val format = MediaFormat.createVideoFormat(mime, videoWidth, videoHeight).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, initialBitrate)
            setInteger(MediaFormat.KEY_FRAME_RATE, targetFps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1) // 1 second keyframe interval
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                setInteger(MediaFormat.KEY_LEVEL, MediaCodecInfo.CodecProfileLevel.AVCLevel51)
                setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileHigh)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                setInteger(MediaFormat.KEY_OPERATING_RATE, 120)
                setInteger(MediaFormat.KEY_PRIORITY, 0) // Real-time priority
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                try {
                    setInteger(MediaFormat.KEY_PREPEND_HEADER_TO_SYNC_FRAMES, 1)
                } catch (_: Exception) {}
            }
        }

        mediaCodec = MediaCodec.createEncoderByType(mime).apply {
            configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            inputSurface = createInputSurface()
            start()
        }
    }

    private fun startEncodingLoop() {
        captureThread = Thread({
            val codec = mediaCodec ?: return@Thread
            val bufferInfo = MediaCodec.BufferInfo()

            Log.i(TAG, "MediaCodec encoding loop started.")

            while (isCapturing.get()) {
                try {
                    val outputBufferIndex = codec.dequeueOutputBuffer(bufferInfo, 2_000)

                    if (outputBufferIndex >= 0) {
                        val outputBuffer: ByteBuffer? = codec.getOutputBuffer(outputBufferIndex)

                        if (outputBuffer != null && bufferInfo.size > 0) {
                            outputBuffer.position(bufferInfo.offset)
                            outputBuffer.limit(bufferInfo.offset + bufferInfo.size)

                            val packetType = when {
                                (bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0 -> VideoServer.PACKET_CONFIG
                                (bufferInfo.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0 -> VideoServer.PACKET_KEYFRAME
                                else -> VideoServer.PACKET_DELTA
                            }

                            // If this is a codec config packet (SPS/PPS), cache framed packet for new clients
                            if (packetType == VideoServer.PACKET_CONFIG) {
                                val cfgBytes = ByteArray(bufferInfo.size)
                                val curPos = outputBuffer.position()
                                outputBuffer.get(cfgBytes)
                                outputBuffer.position(curPos)
                                cachedSpsPps = cfgBytes
                                
                                val framed = java.io.ByteArrayOutputStream()
                                val dos = java.io.DataOutputStream(framed)
                                dos.writeInt(VideoServer.MAGIC)
                                dos.writeByte(VideoServer.PACKET_CONFIG)
                                dos.writeByte(0)
                                dos.writeByte(0)
                                dos.writeByte(0)
                                dos.writeShort(videoWidth)
                                dos.writeShort(videoHeight)
                                dos.writeInt(cfgBytes.size)
                                dos.writeLong(bufferInfo.presentationTimeUs)
                                dos.write(cfgBytes)
                                dos.flush()
                                videoServer?.setCachedConfigPacket(framed.toByteArray())
                                Log.i(TAG, "Cached SPS/PPS configuration (${cfgBytes.size} bytes)")
                            }

                            // For keyframes, guarantee SPS/PPS is prepended so WebCodecs can decode immediately
                            var bufferToSend: ByteBuffer = outputBuffer
                            if (packetType == VideoServer.PACKET_KEYFRAME && cachedSpsPps != null) {
                                val sps = cachedSpsPps!!
                                val keyBytes = ByteArray(bufferInfo.size)
                                val curPos = outputBuffer.position()
                                outputBuffer.get(keyBytes)
                                outputBuffer.position(curPos)

                                var hasSps = false
                                for (i in 0 until minOf(keyBytes.size - 4, 32)) {
                                    if (keyBytes[i] == 0.toByte() && keyBytes[i + 1] == 0.toByte() &&
                                        (keyBytes[i + 2] == 1.toByte() || (keyBytes[i + 2] == 0.toByte() && keyBytes[i + 3] == 1.toByte()))) {
                                        val offset = if (keyBytes[i + 2] == 1.toByte()) i + 3 else i + 4
                                        if ((keyBytes[offset].toInt() and 0x1F) == 7) {
                                            hasSps = true
                                            break
                                        }
                                    }
                                }
                                if (!hasSps) {
                                    val merged = ByteBuffer.allocate(sps.size + keyBytes.size)
                                    merged.put(sps)
                                    merged.put(keyBytes)
                                    merged.flip()
                                    bufferToSend = merged
                                }
                            }

                            videoServer?.sendPacket(
                                packetType,
                                videoWidth,
                                videoHeight,
                                bufferInfo.presentationTimeUs,
                                bufferToSend
                            )
                        }

                        codec.releaseOutputBuffer(outputBufferIndex, false)

                        if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            break
                        }
                    }
                } catch (e: Exception) {
                    if (isCapturing.get()) {
                        Log.e(TAG, "Encoder dequeue error: ${e.message}")
                    }
                    break
                }
            }
            Log.i(TAG, "MediaCodec encoding loop finished.")
        }, "UNIMediaCodec-Encoder").also { it.start() }
    }

    private fun stopCapture() {
        if (!isCapturing.getAndSet(false)) return
        isServiceRunning = false

        try {
            captureThread?.interrupt()
            captureThread = null

            virtualDisplay?.release()
            virtualDisplay = null

            mediaCodec?.stop()
            mediaCodec?.release()
            mediaCodec = null

            inputSurface?.release()
            inputSurface = null

            mediaProjection?.stop()
            mediaProjection = null

            try {
                if (wakeLock?.isHeld == true) {
                    wakeLock?.release()
                }
            } catch (_: Exception) {}
            wakeLock = null

            Log.i(TAG, "Screen capture released clean.")
        } catch (e: Exception) {
            Log.e(TAG, "Error cleaning up screen capture: ${e.message}")
        }
    }

    override fun onDestroy() {
        stopCapture()
        videoServer?.stop()
        videoServer = null
        isServiceRunning = false
        instance = null
        super.onDestroy()
    }

    fun requestSyncFrame(): Boolean {
        val codec = mediaCodec ?: return false
        return try {
            val params = android.os.Bundle()
            params.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0)
            codec.setParameters(params)
            Log.i(TAG, "MediaCodec sync frame requested successfully")
            true
        } catch (e: Exception) {
            Log.w(TAG, "Failed to request sync frame: ${e.message}")
            false
        }
    }

    fun updateEncoderParameters(fps: Int, customBitRate: Int = 0): Boolean {
        val validFps = fps.coerceIn(30, 144)
        targetFps = validFps
        Log.i(TAG, "Updating target FPS to " + validFps + " (Hardware display: " + displayRefreshRate + " Hz)")

        val codec = mediaCodec ?: return false
        return try {
            val params = android.os.Bundle()
            params.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0)
            val bitRate = if (customBitRate > 0) customBitRate else when {
                validFps >= 120 -> 10_000_000
                validFps >= 90 -> 8_000_000
                validFps >= 60 -> 6_000_000
                else -> 4_000_000
            }
            params.putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, bitRate)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                params.putFloat("operating-rate", validFps.toFloat())
            }
            codec.setParameters(params)
            true
        } catch (e: Exception) {
            Log.w(TAG, "Dynamic encoder update failed: " + e.message)
            false
        }
    }

    // VideoServer callbacks
    override fun onVideoServerStarted(port: Int) {
        Log.i(TAG, "Video server listening on loopback port: $port")
    }

    override fun onVideoServerStopped() {
        Log.i(TAG, "Video server stopped")
    }

    override fun onVideoClientConnected(address: String) {
        Log.i(TAG, "Desktop video receiver connected: $address")
        // Request sync-frame / keyframe upon new client connection
        try {
            val params = android.os.Bundle()
            params.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0)
            mediaCodec?.setParameters(params)
        } catch (_: Exception) {}
    }

    override fun onVideoClientDisconnected() {
        Log.i(TAG, "Desktop video receiver disconnected")
    }

    override fun onVideoServerError(message: String) {
        Log.e(TAG, "Video server error: $message")
    }
}
