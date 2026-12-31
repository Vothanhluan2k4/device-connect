package com.deviceconnect.mirror.control

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.deviceconnect.mirror.network.ScrollControlEvent
import com.deviceconnect.mirror.network.SystemAction
import com.deviceconnect.mirror.network.TouchAction
import com.deviceconnect.mirror.network.TouchControlEvent
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.hypot

/**
 * Pure-APK fallback remote control service using Android AccessibilityService.
 * When connected over USB, Desktop can either use the low-latency ADB Input Bridge
 * or route control commands directly to this service over the Wire Protocol socket.
 */
class MirrorAccessibilityService : AccessibilityService() {

    private var activeStroke: GestureDescription.StrokeDescription? = null
    private var lastX: Float = 0f
    private var lastY: Float = 0f
    private var downX: Float = 0f
    private var downY: Float = 0f
    private var movedDuringTouch: Boolean = false

    override fun onServiceConnected() {
        super.onServiceConnected()
        instanceRef.set(this)
        Log.i(TAG, "MirrorAccessibilityService connected")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // No-op: gestures and actions are triggered imperatively by remote events
    }

    override fun onInterrupt() {
        activeStroke = null
    }

    override fun onDestroy() {
        instanceRef.compareAndSet(this, null)
        activeStroke = null
        super.onDestroy()
    }

    fun handleTouch(event: TouchControlEvent, screenWidth: Int, screenHeight: Int) {
        if (screenWidth <= 0 || screenHeight <= 0) return
        val px = (event.xNorm * screenWidth).coerceIn(1f, (screenWidth - 1).toFloat())
        val py = (event.yNorm * screenHeight).coerceIn(1f, (screenHeight - 1).toFloat())

        when (event.action) {
            TouchAction.DOWN -> {
                downX = px
                downY = py
                lastX = px
                lastY = py
                movedDuringTouch = false
                val path = Path().apply { moveTo(px, py) }
                val stroke = GestureDescription.StrokeDescription(path, 0L, 40L, true)
                activeStroke = stroke
                dispatchSafe(stroke)
            }
            TouchAction.MOVE -> {
                val prev = activeStroke ?: return
                val dist = hypot((px - lastX).toDouble(), (py - lastY).toDouble())
                if (dist < 4.0) return
                movedDuringTouch = true
                val path = Path().apply {
                    moveTo(lastX, lastY)
                    lineTo(px, py)
                }
                lastX = px
                lastY = py
                val next = prev.continueStroke(path, 0L, 32L, true)
                activeStroke = next
                dispatchSafe(next)
            }
            TouchAction.UP, TouchAction.CANCEL -> {
                val prev = activeStroke
                activeStroke = null
                if (prev != null) {
                    val path = Path().apply {
                        moveTo(lastX, lastY)
                        if (movedDuringTouch) {
                            lineTo(px, py)
                        }
                    }
                    val endStroke = prev.continueStroke(path, 0L, 24L, false)
                    dispatchSafe(endStroke)
                } else if (event.action == TouchAction.UP) {
                    val tapPath = Path().apply { moveTo(downX, downY) }
                    dispatchSafe(GestureDescription.StrokeDescription(tapPath, 0L, 40L, false))
                }
            }
        }
    }

    fun handleScroll(event: ScrollControlEvent, screenWidth: Int, screenHeight: Int) {
        if (screenWidth <= 0 || screenHeight <= 0) return
        val startX = (event.xNorm * screenWidth).coerceIn(10f, (screenWidth - 10).toFloat())
        val startY = (event.yNorm * screenHeight).coerceIn(10f, (screenHeight - 10).toFloat())

        // Positive deltaY means scroll page down -> swipe finger upward on screen
        val swipeDx = (-event.deltaX * screenWidth * 0.25f).coerceIn(-screenWidth * 0.4f, screenWidth * 0.4f)
        val swipeDy = (-event.deltaY * screenHeight * 0.25f).coerceIn(-screenHeight * 0.4f, screenHeight * 0.4f)
        val endX = (startX + swipeDx).coerceIn(10f, (screenWidth - 10).toFloat())
        val endY = (startY + swipeDy).coerceIn(10f, (screenHeight - 10).toFloat())

        val path = Path().apply {
            moveTo(startX, startY)
            lineTo(endX, endY)
        }
        dispatchSafe(GestureDescription.StrokeDescription(path, 0L, 140L, false))
    }

    fun handleSystemAction(action: Int): Boolean {
        return when (action) {
            SystemAction.BACK -> performGlobalAction(GLOBAL_ACTION_BACK)
            SystemAction.HOME -> performGlobalAction(GLOBAL_ACTION_HOME)
            SystemAction.RECENTS -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            SystemAction.NOTIFICATIONS -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
            SystemAction.QUICK_SETTINGS -> performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
            SystemAction.POWER -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
                } else {
                    false
                }
            }
            else -> false
        }
    }

    fun injectText(text: String): Boolean {
        val focused = findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        return try {
            val current = focused.text?.toString() ?: ""
            val args = Bundle().apply {
                putCharSequence(
                    AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                    current + text,
                )
            }
            focused.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        } finally {
            @Suppress("DEPRECATION")
            focused.recycle()
        }
    }

    private fun dispatchSafe(stroke: GestureDescription.StrokeDescription) {
        try {
            val gesture = GestureDescription.Builder().addStroke(stroke).build()
            dispatchGesture(gesture, null, null)
        } catch (t: Throwable) {
            Log.w(TAG, "Gesture dispatch failed", t)
        }
    }

    companion object {
        private const val TAG = "MirrorAccessibility"
        private val instanceRef = AtomicReference<MirrorAccessibilityService?>(null)

        fun getInstance(): MirrorAccessibilityService? = instanceRef.get()
        fun isEnabled(): Boolean = instanceRef.get() != null
    }
}
