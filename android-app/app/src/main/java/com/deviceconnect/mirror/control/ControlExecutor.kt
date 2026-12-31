package com.deviceconnect.mirror.control

import android.content.Context
import android.media.AudioManager
import android.util.Log
import com.deviceconnect.mirror.network.Packet
import com.deviceconnect.mirror.network.PacketProtocol
import com.deviceconnect.mirror.network.PacketType
import com.deviceconnect.mirror.network.SystemAction

class ControlExecutor(
    context: Context,
    private val clipboardSync: ClipboardSync,
    private val screenSizeProvider: () -> Pair<Int, Int>,
) {
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    fun execute(packet: Packet) {
        try {
            when (packet.type) {
                PacketType.CONTROL_TOUCH -> {
                    val event = PacketProtocol.parseTouchEvent(packet.payload)
                    val (w, h) = screenSizeProvider()
                    MirrorAccessibilityService.getInstance()?.handleTouch(event, w, h)
                }
                PacketType.CONTROL_SCROLL -> {
                    val event = PacketProtocol.parseScrollEvent(packet.payload)
                    val (w, h) = screenSizeProvider()
                    MirrorAccessibilityService.getInstance()?.handleScroll(event, w, h)
                }
                PacketType.CONTROL_SYSTEM -> {
                    if (packet.payload.isEmpty()) return
                    val action = packet.payload[0].toInt() and 0xFF
                    when (action) {
                        SystemAction.VOLUME_UP -> {
                            audioManager.adjustVolume(
                                AudioManager.ADJUST_RAISE,
                                AudioManager.FLAG_SHOW_UI,
                            )
                        }
                        SystemAction.VOLUME_DOWN -> {
                            audioManager.adjustVolume(
                                AudioManager.ADJUST_LOWER,
                                AudioManager.FLAG_SHOW_UI,
                            )
                        }
                        else -> {
                            MirrorAccessibilityService.getInstance()?.handleSystemAction(action)
                        }
                    }
                }
                PacketType.CONTROL_TEXT -> {
                    val text = packet.payload.toString(Charsets.UTF_8)
                    if (text.isNotEmpty()) {
                        val injected = MirrorAccessibilityService.getInstance()?.injectText(text) == true
                        if (!injected) {
                            // Fallback: put text into clipboard so user can paste immediately
                            clipboardSync.setFromRemote(text)
                        }
                    }
                }
                PacketType.CLIPBOARD_SYNC -> {
                    val text = packet.payload.toString(Charsets.UTF_8)
                    if (text.isNotEmpty()) {
                        clipboardSync.setFromRemote(text)
                    }
                }
                PacketType.CONTROL_KEY -> {
                    val keyEvent = PacketProtocol.parseKeyEvent(packet.payload)
                    // Keycode 4 = KEYCODE_BACK, 3 = KEYCODE_HOME when routed over APK fallback
                    if (keyEvent.action == 0) {
                        when (keyEvent.keyCode) {
                            4 -> MirrorAccessibilityService.getInstance()?.handleSystemAction(SystemAction.BACK)
                            3 -> MirrorAccessibilityService.getInstance()?.handleSystemAction(SystemAction.HOME)
                            187 -> MirrorAccessibilityService.getInstance()?.handleSystemAction(SystemAction.RECENTS)
                        }
                    }
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Failed executing control packet type=${packet.type}", t)
        }
    }

    companion object {
        private const val TAG = "ControlExecutor"
    }
}
