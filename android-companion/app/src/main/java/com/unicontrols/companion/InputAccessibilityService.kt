package com.unicontrols.companion

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Point
import android.os.Build
import android.util.Log
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Official Android AccessibilityService for dispatching touchscreen gestures
 * received from UNI Controls desktop Gaming Studio.
 */
class InputAccessibilityService : AccessibilityService() {

    companion object {
        const val TAG = "InputAccessibility"

        var instance: InputAccessibilityService? = null
            private set

        @Volatile
        var currentForegroundPackage: String? = null
            private set

        fun isEnabled(): Boolean = instance != null

        fun getForegroundPackage(): String {
            val cached = currentForegroundPackage
            if (!cached.isNullOrEmpty() && cached != "unknown") {
                return cached
            }
            try {
                val root = instance?.rootInActiveWindow
                val pkg = root?.packageName?.toString()
                if (!pkg.isNullOrEmpty() && !pkg.startsWith("com.android.systemui") && pkg != "android") {
                    currentForegroundPackage = pkg
                    return pkg
                }
            } catch (e: Exception) {
                Log.w(TAG, "Error querying rootInActiveWindow: ${e.message}")
            }
            return currentForegroundPackage ?: "unknown"
        }
    }

    private var screenWidth = 1080
    private var screenHeight = 2400

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        updateScreenDimensions()
        Log.i(TAG, "UNI Controls InputAccessibilityService connected and ready! (Screen: ${screenWidth}x${screenHeight})")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        when (event.eventType) {
            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED,
            AccessibilityEvent.TYPE_WINDOWS_CHANGED -> {
                val pkg = event.packageName?.toString()
                if (!pkg.isNullOrEmpty() && !pkg.startsWith("com.android.systemui") && pkg != "android") {
                    currentForegroundPackage = pkg
                }
            }
        }
    }

    override fun onInterrupt() {
        Log.w(TAG, "InputAccessibilityService interrupted")
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
        Log.i(TAG, "InputAccessibilityService destroyed")
    }

    private fun updateScreenDimensions() {
        try {
            val wm = getSystemService(WINDOW_SERVICE) as WindowManager
            val display = wm.defaultDisplay
            val size = Point()
            display.getRealSize(size)
            screenWidth = size.x
            screenHeight = size.y
        } catch (e: Exception) {
            Log.w(TAG, "Could not get real display size: ${e.message}")
        }
    }

    fun dispatchTap(normX: Float, normY: Float, durationMs: Long = 50): Boolean {
        updateScreenDimensions()
        val x = (normX * screenWidth).coerceIn(0f, screenWidth.toFloat())
        val y = (normY * screenHeight).coerceIn(0f, screenHeight.toFloat())

        val path = Path().apply {
            moveTo(x, y)
            lineTo(x, y) // Required by Android to define valid touch down and up coordinates
        }

        val stroke = GestureDescription.StrokeDescription(path, 0, durationMs.coerceIn(20, 2000))
        val gesture = GestureDescription.Builder().addStroke(stroke).build()

        val dispatched = dispatchGesture(gesture, null, null)
        if (!dispatched) {
            Log.w(TAG, "dispatchGesture rejected immediately by system for tap at ($x, $y)")
            return false
        }
        return true
    }

    fun dispatchSwipe(startXNorm: Float, startYNorm: Float, endXNorm: Float, endYNorm: Float, durationMs: Long = 150): Boolean {
        updateScreenDimensions()
        val sx = (startXNorm * screenWidth).coerceIn(0f, screenWidth.toFloat())
        val sy = (startYNorm * screenHeight).coerceIn(0f, screenHeight.toFloat())
        val ex = (endXNorm * screenWidth).coerceIn(0f, screenWidth.toFloat())
        val ey = (endYNorm * screenHeight).coerceIn(0f, screenHeight.toFloat())

        val path = Path().apply {
            moveTo(sx, sy)
            lineTo(ex, ey)
        }

        val stroke = GestureDescription.StrokeDescription(path, 0, durationMs.coerceIn(20, 1000))
        val gesture = GestureDescription.Builder().addStroke(stroke).build()

        val dispatched = dispatchGesture(gesture, null, null)
        if (!dispatched) {
            Log.w(TAG, "dispatchGesture rejected immediately for swipe from ($sx, $sy) to ($ex, $ey)")
            return false
        }
        return true
    }

    fun dispatchDrag(pointsNorm: List<Pair<Float, Float>>, durationMs: Long = 300): Boolean {
        if (pointsNorm.isEmpty()) return false
        updateScreenDimensions()

        val path = Path()
        val first = pointsNorm.first()
        path.moveTo(
            (first.first * screenWidth).coerceIn(0f, screenWidth.toFloat()),
            (first.second * screenHeight).coerceIn(0f, screenHeight.toFloat())
        )

        for (i in 1 until pointsNorm.size) {
            val pt = pointsNorm[i]
            path.lineTo(
                (pt.first * screenWidth).coerceIn(0f, screenWidth.toFloat()),
                (pt.second * screenHeight).coerceIn(0f, screenHeight.toFloat())
            )
        }

        val stroke = GestureDescription.StrokeDescription(path, 0, durationMs.coerceAtLeast(50))
        val gesture = GestureDescription.Builder().addStroke(stroke).build()

        return dispatchGesture(gesture, null, null)
    }
}
