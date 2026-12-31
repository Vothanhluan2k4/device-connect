package com.deviceconnect.mirror.capture

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.os.Build
import android.os.SystemClock
import android.util.Log
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

class AudioCaptureEncoder(
    private val mediaProjection: MediaProjection,
    private val onAudioConfig: (jsonBytes: ByteArray) -> Unit,
    private val onAudioFrame: (opusBytes: ByteArray, ptsUs: Long) -> Unit,
    private val onError: (Throwable) -> Unit,
) {
    private val running = AtomicBoolean(false)
    private var captureThread: Thread? = null
    private var drainThread: Thread? = null
    private var audioRecord: AudioRecord? = null
    private var mediaCodec: MediaCodec? = null

    @Volatile
    var lastAudioConfig: ByteArray? = null
        private set

    @SuppressLint("MissingPermission")
    fun start() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            Log.w(TAG, "AudioPlaybackCapture requires Android 10 (API 29)+")
            return
        }
        if (!running.compareAndSet(false, true)) return

        try {
            val captureConfig = AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build()

            val audioFormat = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(SAMPLE_RATE)
                .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                .build()

            val minBufBytes = AudioRecord.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_STEREO,
                AudioFormat.ENCODING_PCM_16BIT,
            ).coerceAtLeast(FRAME_BYTES * 4)

            val record = AudioRecord.Builder()
                .setAudioFormat(audioFormat)
                .setBufferSizeInBytes(minBufBytes)
                .setAudioPlaybackCaptureConfig(captureConfig)
                .build()

            val codecFormat = MediaFormat.createAudioFormat(
                MediaFormat.MIMETYPE_AUDIO_OPUS,
                SAMPLE_RATE,
                CHANNELS,
            ).apply {
                setInteger(MediaFormat.KEY_BIT_RATE, BITRATE)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, FRAME_BYTES * 2)
            }

            val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
            codec.configure(codecFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()

            audioRecord = record
            mediaCodec = codec

            val configJson = JSONObject().apply {
                put("codec", "opus")
                put("sampleRate", SAMPLE_RATE)
                put("channels", CHANNELS)
                put("frameDurationMs", 20)
            }.toString().toByteArray(Charsets.UTF_8)
            lastAudioConfig = configJson
            onAudioConfig(configJson)

            record.startRecording()

            captureThread = Thread(::captureLoop, "DeviceConnect-AudioCapture").apply { start() }
            drainThread = Thread(::drainLoop, "DeviceConnect-AudioDrain").apply { start() }
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to start AudioCaptureEncoder", t)
            stop()
            onError(t)
        }
    }

    private fun captureLoop() {
        val pcmBuffer = ByteArray(FRAME_BYTES)
        val record = audioRecord ?: return
        val codec = mediaCodec ?: return

        while (running.get()) {
            val read = record.read(pcmBuffer, 0, pcmBuffer.size, AudioRecord.READ_BLOCKING)
            if (read <= 0) continue

            val inputIndex = try {
                codec.dequeueInputBuffer(10_000L)
            } catch (_: IllegalStateException) {
                break
            }
            if (inputIndex < 0) continue

            try {
                val inputBuf = codec.getInputBuffer(inputIndex) ?: continue
                inputBuf.clear()
                val toWrite = read.coerceAtMost(inputBuf.remaining())
                inputBuf.put(pcmBuffer, 0, toWrite)
                val ptsUs = SystemClock.elapsedRealtimeNanos() / 1000L
                codec.queueInputBuffer(inputIndex, 0, toWrite, ptsUs, 0)
            } catch (t: Throwable) {
                if (running.get()) Log.w(TAG, "Audio input queue error", t)
                break
            }
        }
    }

    private fun drainLoop() {
        val codec = mediaCodec ?: return
        val info = MediaCodec.BufferInfo()

        while (running.get()) {
            val outputIndex = try {
                codec.dequeueOutputBuffer(info, 20_000L)
            } catch (_: IllegalStateException) {
                break
            }
            if (outputIndex >= 0) {
                try {
                    val outBuf = codec.getOutputBuffer(outputIndex)
                    val isConfig = (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0
                    if (outBuf != null && info.size > 0 && !isConfig) {
                        outBuf.position(info.offset)
                        outBuf.limit(info.offset + info.size)
                        val opusBytes = ByteArray(info.size)
                        outBuf.get(opusBytes)
                        onAudioFrame(opusBytes, info.presentationTimeUs)
                    }
                } finally {
                    try {
                        codec.releaseOutputBuffer(outputIndex, false)
                    } catch (_: IllegalStateException) {
                        break
                    }
                }
            }
        }
    }

    fun stop() {
        running.set(false)
        captureThread?.interrupt()
        drainThread?.interrupt()
        try {
            audioRecord?.stop()
        } catch (_: Throwable) {
        }
        try {
            audioRecord?.release()
        } catch (_: Throwable) {
        }
        audioRecord = null

        try {
            mediaCodec?.stop()
        } catch (_: Throwable) {
        }
        try {
            mediaCodec?.release()
        } catch (_: Throwable) {
        }
        mediaCodec = null
        captureThread = null
        drainThread = null
    }

    companion object {
        private const val TAG = "AudioCaptureEncoder"
        const val SAMPLE_RATE = 48_000
        const val CHANNELS = 2
        const val BITRATE = 128_000
        // 20ms of 48kHz stereo 16-bit PCM = 960 samples * 2 ch * 2 bytes = 3840 bytes
        const val FRAME_BYTES = 3840
    }
}
