package com.deviceconnect.mirror.control

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log

/**
 * Bidirectional clipboard synchronizer with echo-loop suppression.
 */
class ClipboardSync(
    context: Context,
    private val onLocalClipboardChanged: (text: String) -> Unit,
) {
    private val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var lastRemoteText: String? = null

    private val listener = ClipboardManager.OnPrimaryClipChangedListener {
        val text = readPrimaryText() ?: return@OnPrimaryClipChangedListener
        if (text == lastRemoteText) {
            // Suppress echo of clipboard text that originated from Desktop
            lastRemoteText = null
            return@OnPrimaryClipChangedListener
        }
        onLocalClipboardChanged(text)
    }

    fun start() {
        mainHandler.post {
            try {
                clipboard.addPrimaryClipChangedListener(listener)
            } catch (t: Throwable) {
                Log.w(TAG, "Unable to register clipboard listener", t)
            }
        }
    }

    fun stop() {
        mainHandler.post {
            try {
                clipboard.removePrimaryClipChangedListener(listener)
            } catch (_: Throwable) {
            }
        }
    }

    fun setFromRemote(text: String) {
        mainHandler.post {
            try {
                lastRemoteText = text
                clipboard.setPrimaryClip(ClipData.newPlainText("DeviceConnect", text))
            } catch (t: Throwable) {
                Log.w(TAG, "Unable to update Android clipboard", t)
            }
        }
    }

    private fun readPrimaryText(): String? {
        val clip = clipboard.primaryClip ?: return null
        if (clip.itemCount == 0) return null
        return clip.getItemAt(0).text?.toString()?.takeIf { it.isNotEmpty() }
    }

    companion object {
        private const val TAG = "ClipboardSync"
    }
}
