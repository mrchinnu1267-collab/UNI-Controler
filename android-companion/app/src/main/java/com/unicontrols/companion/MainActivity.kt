package com.unicontrols.companion

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.Button
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity(), CompanionServer.ServerListener {

    private lateinit var tvServerState: TextView
    private lateinit var tvServerAddress: TextView
    private lateinit var tvClientState: TextView
    private lateinit var tvProtocolVersion: TextView
    private lateinit var tvLogs: TextView
    private lateinit var scrollLogs: ScrollView
    private lateinit var btnStart: Button
    private lateinit var btnStop: Button
    private lateinit var btnStartCapture: Button
    private lateinit var btnStopCapture: Button
    private lateinit var dotServer: View
    private lateinit var dotClient: View

    private var server: CompanionServer? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val timeFormatter = SimpleDateFormat("HH:mm:ss", Locale.getDefault())
    private var isHandshakeVerified = false

    private val sessionWatchdog = Runnable {
        isHandshakeVerified = false
        tvClientState.text = "Disconnected"
        dotClient.setBackgroundResource(R.drawable.dot_inactive)
        appendLog("Session timeout: Desktop client disconnected.")
    }

    private val screenCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            appendLog("Screen capture permission GRANTED by user.")
            val serviceIntent = Intent(this, ScreenCaptureService::class.java).apply {
                action = ScreenCaptureService.ACTION_START
                putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, result.data)
            }
            startForegroundService(serviceIntent)
            btnStartCapture.isEnabled = false
            btnStopCapture.isEnabled = true
        } else {
            appendLog("Screen capture permission DENIED by user.")
            btnStartCapture.isEnabled = true
            btnStopCapture.isEnabled = false
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_main)

        tvServerState = findViewById(R.id.tvServerState)
        tvServerAddress = findViewById(R.id.tvServerAddress)
        tvClientState = findViewById(R.id.tvClientState)
        tvProtocolVersion = findViewById(R.id.tvProtocolVersion)
        tvLogs = findViewById(R.id.tvLogs)
        scrollLogs = findViewById(R.id.scrollLogs)
        btnStart = findViewById(R.id.btnStart)
        btnStop = findViewById(R.id.btnStop)
        btnStartCapture = findViewById(R.id.btnStartCapture)
        btnStopCapture = findViewById(R.id.btnStopCapture)
        dotServer = findViewById(R.id.dotServer)
        dotClient = findViewById(R.id.dotClient)

        server = CompanionServer(this)

        tvProtocolVersion.text = "Protocol v${CompanionServer.PROTOCOL_VERSION} · App v${CompanionServer.COMPANION_VERSION}"
        tvServerAddress.text = "${CompanionServer.BIND_HOST}:${CompanionServer.BIND_PORT} (Video: 28101)"

        btnStart.setOnClickListener {
            appendLog("User requested: Start Server")
            server?.start()
        }

        btnStop.setOnClickListener {
            appendLog("User requested: Stop Server")
            server?.stop()
        }

        btnStartCapture.setOnClickListener {
            requestScreenCapture()
        }

        btnStopCapture.setOnClickListener {
            appendLog("Stopping Screen Capture Service...")
            val stopIntent = Intent(this, ScreenCaptureService::class.java).apply {
                action = ScreenCaptureService.ACTION_STOP
            }
            startService(stopIntent)
            btnStartCapture.isEnabled = true
            btnStopCapture.isEnabled = false
        }

        // Auto-start control TCP server when app opens
        server?.start()
    }

    private fun requestScreenCapture() {
        appendLog("Requesting MediaProjection screen sharing permission...")
        val mpManager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val intent = mpManager.createScreenCaptureIntent()
        screenCaptureLauncher.launch(intent)
    }

    override fun onDestroy() {
        super.onDestroy()
        server?.stop()
    }

    private fun appendLog(message: String) {
        val timestamp = timeFormatter.format(Date())
        mainHandler.post {
            tvLogs.append("[$timestamp] $message\n")
            scrollLogs.post {
                scrollLogs.fullScroll(ScrollView.FOCUS_DOWN)
            }
        }
    }

    override fun onServerStarted(host: String, port: Int) {
        mainHandler.post {
            tvServerState.text = "Listening ($host:$port)"
            dotServer.setBackgroundResource(R.drawable.dot_active)
            btnStart.isEnabled = false
            btnStop.isEnabled = true
        }
    }

    override fun onServerStopped() {
        mainHandler.removeCallbacks(sessionWatchdog)
        isHandshakeVerified = false
        mainHandler.post {
            tvServerState.text = "Stopped"
            tvClientState.text = "Disconnected"
            dotServer.setBackgroundResource(R.drawable.dot_inactive)
            dotClient.setBackgroundResource(R.drawable.dot_inactive)
            btnStart.isEnabled = true
            btnStop.isEnabled = false
        }
    }

    override fun onClientConnected(remoteAddress: String) {
        mainHandler.post {
            if (!isHandshakeVerified) {
                tvClientState.text = "Connected (Handshake pending...)"
                dotClient.setBackgroundResource(R.drawable.dot_pending)
            }
        }
    }

    override fun onClientDisconnected() {
        mainHandler.post {
            if (isHandshakeVerified) {
                // Keep verified state active for watchdog duration (15000ms)
                // When desktop polls get_foreground_app or sends inputs, watchdog resets
                mainHandler.removeCallbacks(sessionWatchdog)
                mainHandler.postDelayed(sessionWatchdog, 15000)
            } else {
                tvClientState.text = "Disconnected"
                dotClient.setBackgroundResource(R.drawable.dot_inactive)
            }
        }
    }

    override fun onHandshakeCompleted(protocolVersion: Int, companionVersion: String) {
        mainHandler.removeCallbacks(sessionWatchdog)
        isHandshakeVerified = true
        mainHandler.post {
            tvClientState.text = "Handshake Verified (v$protocolVersion)"
            dotClient.setBackgroundResource(R.drawable.dot_active)
        }
    }

    override fun onClientActivity() {
        if (isHandshakeVerified) {
            mainHandler.removeCallbacks(sessionWatchdog)
            mainHandler.postDelayed(sessionWatchdog, 15000)
        }
    }

    override fun onError(message: String) {
        appendLog("ERROR: $message")
    }

    override fun onLogMessage(message: String) {
        appendLog(message)
    }
}
