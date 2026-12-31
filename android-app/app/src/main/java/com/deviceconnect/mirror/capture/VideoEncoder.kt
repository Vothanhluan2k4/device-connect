package com.deviceconnect.mirror.capture

import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import kotlin.math.max
import kotlin.math.roundToInt

enum class VideoCodecType(val mimeType: String, val wireName: String) {
    H264(MediaFormat.MIMETYPE_VIDEO_AVC, "h264"),
    H265(MediaFormat.MIMETYPE_VIDEO_HEVC, "h265"),
}

data class VideoStreamSpec(
    val width: Int,
    val height: Int,
    val dpi: Int,
    val fps: Int = 60,
    val bitrate: Int = 8_000_000,
    val codec: VideoCodecType = VideoCodecType.H264,
    val iFrameIntervalSec: Int = 2,
) {
    companion object {
        /**
         * Scales screen dimensions so the longest edge <= [maxSize] while preserving
         * aspect ratio and aligning both dimensions to multiples of 16 (required by
         * hardware H.264/H.265 encoders).
         */
        fun computeAlignedDimensions(
            rawWidth: Int,
            rawHeight: Int,
            maxSize: Int,
        ): Pair<Int, Int> {
            require(rawWidth > 0 && rawHeight > 0) { "Screen dimensions must be positive" }
            val longest = max(rawWidth, rawHeight)
            val scale = if (maxSize in 1 until longest) {
                maxSize.toDouble() / longest.toDouble()
            } else {
                1.0
            }
            val scaledW = alignTo16((rawWidth * scale).roundToInt())
            val scaledH = alignTo16((rawHeight * scale).roundToInt())
            return Pair(scaledW, scaledH)
        }

        fun alignTo16(value: Int): Int {
            val clamped = max(16, value)
            return ((clamped + 8) / 16) * 16
        }
    }
}

class VideoEncoder(
    private val mediaProjection: MediaProjection,
    private val onVideoConfig: (configBytes: ByteArray, isHevc: Boolean, spec: VideoStreamSpec) -> Unit,
    private val onVideoFrame: (frameBytes: ByteArray, ptsUs: Long, isKeyFrame: Boolean, isHevc: Boolean) -> Unit,
    private val onError: (Throwable) -> Unit,
) {
    private val lock = Any()
    private var codecThread: HandlerThread? = null
    private var codecHandler: Handler? = null
    private var mediaCodec: MediaCodec? = null
    private var inputSurface: Surface? = null
    private var virtualDisplay: VirtualDisplay? = null

    @Volatile
    var currentSpec: VideoStreamSpec? = null
        private set

    @Volatile
    var lastCodecConfig: ByteArray? = null
        private set

    fun start(spec: VideoStreamSpec) {
        synchronized(lock) {
            currentSpec = spec
            if (codecThread == null) {
                codecThread = HandlerThread("DeviceConnect-VideoEncoder").apply { start() }
                codecHandler = Handler(codecThread!!.looper)
            }
            startCodecLocked(spec)
        }
    }

    /**
     * Reconfigures the encoder and resizes the existing VirtualDisplay in-place
     * (crucial on Android 14+ where MediaProjection tokens are single-use).
     */
    fun reconfigure(newSpec: VideoStreamSpec) {
        synchronized(lock) {
            currentSpec = newSpec
            lastCodecConfig = null
            stopCodecOnlyLocked()
            startCodecLocked(newSpec)
        }
    }

    fun requestSyncFrame() {
        synchronized(lock) {
            val codec = mediaCodec ?: return
            try {
                val params = Bundle().apply {
                    putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0)
                }
                codec.setParameters(params)
            } catch (t: Throwable) {
                Log.w(TAG, "Failed to request sync frame", t)
            }
        }
    }

    fun stop() {
        synchronized(lock) {
            stopCodecOnlyLocked()
            virtualDisplay?.release()
            virtualDisplay = null
            codecThread?.quitSafely()
            codecThread = null
            codecHandler = null
            lastCodecConfig = null
        }
    }

    private fun startCodecLocked(spec: VideoStreamSpec) {
        val isHevc = spec.codec == VideoCodecType.H265
        val format = buildMediaFormat(spec)

        val codec = MediaCodec.createEncoderByType(spec.codec.mimeType)
        codec.setCallback(
            object : MediaCodec.Callback() {
                override fun onInputBufferAvailable(mc: MediaCodec, index: Int) {
                    // Surface input mode does not use input buffers
                }

                override fun onOutputBufferAvailable(
                    mc: MediaCodec,
                    index: Int,
                    info: MediaCodec.BufferInfo,
                ) {
                    try {
                        val buffer = mc.getOutputBuffer(index)
                        if (buffer != null && info.size > 0) {
                            buffer.position(info.offset)
                            buffer.limit(info.offset + info.size)
                            val data = ByteArray(info.size)
                            buffer.get(data)

                            val isConfig = (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0
                            if (isConfig) {
                                lastCodecConfig = data
                                onVideoConfig(data, isHevc, spec)
                            } else {
                                val isKeyFrame = (info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0
                                onVideoFrame(data, info.presentationTimeUs, isKeyFrame, isHevc)
                            }
                        }
                    } catch (t: Throwable) {
                        Log.e(TAG, "Error handling encoded video output buffer", t)
                    } finally {
                        try {
                            mc.releaseOutputBuffer(index, false)
                        } catch (_: IllegalStateException) {
                            // Codec was released concurrently during stop/reconfigure
                        }
                    }
                }

                override fun onError(mc: MediaCodec, e: MediaCodec.CodecException) {
                    Log.e(TAG, "MediaCodec video error", e)
                    onError(e)
                }

                override fun onOutputFormatChanged(mc: MediaCodec, format: MediaFormat) {
                    Log.i(TAG, "Video output format changed: $format")
                }
            },
            codecHandler,
        )

        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        val surface = codec.createInputSurface()
        codec.start()

        mediaCodec = codec
        inputSurface = surface

        val existingDisplay = virtualDisplay
        if (existingDisplay == null) {
            virtualDisplay = mediaProjection.createVirtualDisplay(
                "DeviceConnectDisplay",
                spec.width,
                spec.height,
                spec.dpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                surface,
                null,
                null,
            )
        } else {
            existingDisplay.resize(spec.width, spec.height, spec.dpi)
            existingDisplay.surface = surface
        }
    }

    private fun stopCodecOnlyLocked() {
        virtualDisplay?.surface = null
        try {
            mediaCodec?.stop()
        } catch (_: Throwable) {
        }
        try {
            mediaCodec?.release()
        } catch (_: Throwable) {
        }
        mediaCodec = null

        try {
            inputSurface?.release()
        } catch (_: Throwable) {
        }
        inputSurface = null
    }

    companion object {
        private const val TAG = "VideoEncoder"

        fun buildMediaFormat(spec: VideoStreamSpec): MediaFormat {
            return MediaFormat.createVideoFormat(spec.codec.mimeType, spec.width, spec.height).apply {
                setInteger(
                    MediaFormat.KEY_COLOR_FORMAT,
                    MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface,
                )
                setInteger(MediaFormat.KEY_BIT_RATE, spec.bitrate)
                setInteger(MediaFormat.KEY_FRAME_RATE, spec.fps)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, spec.iFrameIntervalSec)
                // Re-emit static screens every 100ms so late joiners and transitions stay crisp
                setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100_000L)
                setInteger(MediaFormat.KEY_PRIORITY, 0) // Realtime priority
                setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0) // Zero frame reordering latency
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    setInteger(MediaFormat.KEY_LOW_LATENCY, 1)
                }
            }
        }
    }
}
