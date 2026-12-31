package com.deviceconnect.mirror.service

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.display.DisplayManager
import android.hardware.usb.UsbAccessory
import android.hardware.usb.UsbManager
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.DisplayMetrics
import android.util.Log
import android.view.Display
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.deviceconnect.mirror.R
import com.deviceconnect.mirror.capture.AudioCaptureEncoder
import com.deviceconnect.mirror.capture.VideoCodecType
import com.deviceconnect.mirror.capture.VideoEncoder
import com.deviceconnect.mirror.capture.VideoStreamSpec
import com.deviceconnect.mirror.control.ClipboardSync
import com.deviceconnect.mirror.control.ControlExecutor
import com.deviceconnect.mirror.control.MirrorAccessibilityService
import com.deviceconnect.mirror.network.DiscoveryBeacon
import com.deviceconnect.mirror.network.Packet
import com.deviceconnect.mirror.network.PacketFlags
import com.deviceconnect.mirror.network.PacketProtocol
import com.deviceconnect.mirror.network.PacketType
import com.deviceconnect.mirror.network.StreamServer
import com.deviceconnect.mirror.network.StreamServerListener
import com.deviceconnect.mirror.network.StreamTransport
import com.deviceconnect.mirror.network.UsbAccessoryTransport
import com.deviceconnect.mirror.ui.MainActivity
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject

data class MirrorUiState(
    val running: Boolean = false,
    val clientConnected: Boolean = false,
    val transportLabel: String = "USB Cable (No Debugging)",
    val width: Int = 0,
    val height: Int = 0,
    val fps: Int = 60,
    val bitrate: Int = 8_000_000,
    val codec: VideoCodecType = VideoCodecType.H264,
    val audioEnabled: Boolean = true,
    val lastError: String? = null,
)

class MirrorForegroundService : Service(), StreamServerListener {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var mediaProjection: MediaProjection? = null
    private var videoEncoder: VideoEncoder? = null
    private var audioEncoder: AudioCaptureEncoder? = null
    private var streamTransport: StreamTransport? = null
    private var discoveryBeacon: DiscoveryBeacon? = null
    private var clipboardSync: ClipboardSync? = null
    private var controlExecutor: ControlExecutor? = null
    private var displayManager: DisplayManager? = null
    private var activeAccessory: UsbAccessory? = null
    private var usbDetachReceiverRegistered = false

    private var requestedMaxSize: Int = 1080
    private var requestedFps: Int = 60
    private var requestedBitrate: Int = 8_000_000
    private var requestedCodec: VideoCodecType = VideoCodecType.H264
    private var audioRequested: Boolean = true
    private var lastRotation: Int = -1

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            Log.i(TAG, "MediaProjection stopped by system/user")
            stopMirrorSession()
            stopSelf()
        }
    }

    private val usbDetachReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == UsbManager.ACTION_USB_ACCESSORY_DETACHED) {
                Log.i(TAG, "USB cable detached — stopping AOA mirror session")
                stopMirrorSession()
                stopSelf()
            }
        }
    }

    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) = Unit
        override fun onDisplayRemoved(displayId: Int) = Unit
        override fun onDisplayChanged(displayId: Int) {
            if (displayId != Display.DEFAULT_DISPLAY) return
            val rotation = getCurrentDisplayRotation()
            if (rotation != lastRotation) {
                lastRotation = rotation
                handleOrientationOrConfigChange(orientationChanged = true)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopMirrorSession()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
                val resultData = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(EXTRA_RESULT_DATA)
                }
                val accessory = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(EXTRA_USB_ACCESSORY, UsbAccessory::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(EXTRA_USB_ACCESSORY)
                }

                audioRequested = intent.getBooleanExtra(EXTRA_AUDIO_ENABLED, true)
                requestedCodec = if (intent.getBooleanExtra(EXTRA_USE_HEVC, false)) {
                    VideoCodecType.H265
                } else {
                    VideoCodecType.H264
                }

                if (resultCode != Activity.RESULT_OK || resultData == null) {
                    Log.e(TAG, "Missing MediaProjection grant")
                    stopSelf()
                    return START_NOT_STICKY
                }

                startForegroundWithProjectionType(isAoa = accessory != null)
                startMirrorSession(resultCode, resultData, accessory)
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        stopMirrorSession()
        super.onDestroy()
    }

    private fun startForegroundWithProjectionType(isAoa: Boolean) {
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        )
        manager.createNotificationChannel(channel)

        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, MirrorForegroundService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        val text = if (isAoa) {
            "Streaming screen over USB cable (No USB Debugging)"
        } else {
            getString(R.string.notification_text)
        }

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_mirror)
            .setContentTitle(getString(R.string.notification_title))
            .setContentText(text)
            .setContentIntent(openIntent)
            .addAction(0, getString(R.string.action_stop_mirror), stopIntent)
            .setOngoing(true)
            .build()

        val hasRecordAudio = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO,
        ) == PackageManager.PERMISSION_GRANTED

        var fgType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && audioRequested && hasRecordAudio) {
            fgType = fgType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, fgType)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun startMirrorSession(
        resultCode: Int,
        resultData: Intent,
        requestedAccessory: UsbAccessory?,
    ) {
        stopMirrorSession()

        val projectionMgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = projectionMgr.getMediaProjection(resultCode, resultData)
        if (projection == null) {
            _uiState.value = _uiState.value.copy(lastError = "Failed to acquire MediaProjection")
            stopSelf()
            return
        }
        projection.registerCallback(projectionCallback, mainHandler)
        mediaProjection = projection

        val clipboard = ClipboardSync(this) { localText ->
            streamTransport?.sendPriority(
                Packet(
                    type = PacketType.CLIPBOARD_SYNC,
                    payload = localText.toByteArray(Charsets.UTF_8),
                ),
            )
        }
        clipboard.start()
        clipboardSync = clipboard

        controlExecutor = ControlExecutor(this, clipboard) {
            val (rawW, rawH, _) = getCurrentDisplayMetrics()
            Pair(rawW, rawH)
        }

        // Prefer USB Accessory (AOA — no USB Debugging); fall back to ADB TCP server if no accessory attached
        val usbManager = getSystemService(Context.USB_SERVICE) as UsbManager
        val accessory = requestedAccessory ?: usbManager.accessoryList?.firstOrNull()
        val pfd = if (accessory != null && usbManager.hasPermission(accessory)) {
            usbManager.openAccessory(accessory)
        } else {
            null
        }

        val transportLabel: String
        val transport: StreamTransport
        if (pfd != null) {
            activeAccessory = accessory
            transport = UsbAccessoryTransport(pfd, this)
            transportLabel = "USB Cable (AOA • No Debugging)"
            registerUsbDetachReceiver()
        } else {
            transport = StreamServer(PacketProtocol.DEFAULT_PORT, this)
            val beacon = DiscoveryBeacon(PacketProtocol.DEFAULT_PORT)
            beacon.start()
            discoveryBeacon = beacon
            transportLabel = DiscoveryBeacon.formatDisplayAddress(PacketProtocol.DEFAULT_PORT)
        }
        streamTransport = transport

        val spec = buildCurrentVideoSpec()
        val encoder = VideoEncoder(
            mediaProjection = projection,
            onVideoConfig = { configBytes, isHevc, activeSpec ->
                val flags = if (isHevc) PacketFlags.CODEC_HEVC else PacketFlags.NONE
                streamTransport?.sendPriority(
                    Packet(
                        type = PacketType.VIDEO_CONFIG,
                        flags = flags,
                        payload = configBytes,
                    ),
                )
                _uiState.value = _uiState.value.copy(
                    width = activeSpec.width,
                    height = activeSpec.height,
                    fps = activeSpec.fps,
                    bitrate = activeSpec.bitrate,
                    codec = activeSpec.codec,
                )
            },
            onVideoFrame = { frameBytes, ptsUs, isKeyFrame, isHevc ->
                streamTransport?.sendVideoFrame(frameBytes, ptsUs, isKeyFrame, isHevc)
            },
            onError = { err ->
                _uiState.value = _uiState.value.copy(lastError = err.message)
            },
        )
        videoEncoder = encoder
        encoder.start(spec)

        maybeStartAudioCapture(projection)

        lastRotation = getCurrentDisplayRotation()
        displayManager = (getSystemService(Context.DISPLAY_SERVICE) as DisplayManager).also {
            it.registerDisplayListener(displayListener, mainHandler)
        }

        transport.start()

        _uiState.value = MirrorUiState(
            running = true,
            clientConnected = transport.hasClient(),
            transportLabel = transportLabel,
            width = spec.width,
            height = spec.height,
            fps = spec.fps,
            bitrate = spec.bitrate,
            codec = spec.codec,
            audioEnabled = audioEncoder != null,
        )
    }

    private fun registerUsbDetachReceiver() {
        if (usbDetachReceiverRegistered) return
        val filter = IntentFilter(UsbManager.ACTION_USB_ACCESSORY_DETACHED)
        ContextCompat.registerReceiver(
            this,
            usbDetachReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        usbDetachReceiverRegistered = true
    }

    private fun maybeStartAudioCapture(projection: MediaProjection) {
        audioEncoder?.stop()
        audioEncoder = null
        if (!audioRequested) return

        val hasRecordAudio = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO,
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasRecordAudio) {
            Log.w(TAG, "RECORD_AUDIO permission not granted; streaming video only")
            return
        }

        val audio = AudioCaptureEncoder(
            mediaProjection = projection,
            onAudioConfig = { cfgBytes ->
                streamTransport?.sendPriority(
                    Packet(type = PacketType.AUDIO_CONFIG, payload = cfgBytes),
                )
            },
            onAudioFrame = { opusBytes, ptsUs ->
                streamTransport?.sendAudioFrame(opusBytes, ptsUs)
            },
            onError = { err ->
                Log.w(TAG, "Audio capture error (continuing video-only)", err)
            },
        )
        audioEncoder = audio
        audio.start()
    }

    private fun handleOrientationOrConfigChange(orientationChanged: Boolean) {
        val encoder = videoEncoder ?: return
        val newSpec = buildCurrentVideoSpec()
        encoder.reconfigure(newSpec)
        val flags = if (orientationChanged) PacketFlags.ORIENTATION_CHANGED else PacketFlags.NONE
        streamTransport?.sendPriority(
            Packet(
                type = PacketType.HELLO,
                flags = flags,
                payload = buildHelloPayload(),
            ),
        )
        _uiState.value = _uiState.value.copy(
            width = newSpec.width,
            height = newSpec.height,
            fps = newSpec.fps,
            bitrate = newSpec.bitrate,
            codec = newSpec.codec,
        )
    }

    private fun buildCurrentVideoSpec(): VideoStreamSpec {
        val (rawW, rawH, dpi) = getCurrentDisplayMetrics()
        val (alignedW, alignedH) = VideoStreamSpec.computeAlignedDimensions(
            rawW,
            rawH,
            requestedMaxSize,
        )
        return VideoStreamSpec(
            width = alignedW,
            height = alignedH,
            dpi = dpi,
            fps = requestedFps,
            bitrate = requestedBitrate,
            codec = requestedCodec,
        )
    }

    private fun getCurrentDisplayMetrics(): Triple<Int, Int, Int> {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = wm.currentWindowMetrics.bounds
            val dpi = resources.configuration.densityDpi
            Triple(bounds.width(), bounds.height(), dpi)
        } else {
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            wm.defaultDisplay.getRealMetrics(metrics)
            Triple(metrics.widthPixels, metrics.heightPixels, metrics.densityDpi)
        }
    }

    private fun getCurrentDisplayRotation(): Int {
        val dm = getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
        return dm.getDisplay(Display.DEFAULT_DISPLAY)?.rotation ?: 0
    }

    private fun stopMirrorSession() {
        if (usbDetachReceiverRegistered) {
            try {
                unregisterReceiver(usbDetachReceiver)
            } catch (_: Throwable) {
            }
            usbDetachReceiverRegistered = false
        }
        activeAccessory = null

        displayManager?.unregisterDisplayListener(displayListener)
        displayManager = null

        discoveryBeacon?.stop()
        discoveryBeacon = null

        streamTransport?.stop()
        streamTransport = null

        clipboardSync?.stop()
        clipboardSync = null
        controlExecutor = null

        audioEncoder?.stop()
        audioEncoder = null

        videoEncoder?.stop()
        videoEncoder = null

        mediaProjection?.unregisterCallback(projectionCallback)
        try {
            mediaProjection?.stop()
        } catch (_: Throwable) {
        }
        mediaProjection = null

        _uiState.value = MirrorUiState(running = false)
    }

    // --- StreamServerListener ---

    override fun onClientConnected(remoteAddress: String) {
        _uiState.value = _uiState.value.copy(clientConnected = true, lastError = null)
    }

    override fun onClientDisconnected() {
        _uiState.value = _uiState.value.copy(clientConnected = false)
    }

    override fun onStreamConfigRequested(configJson: String) {
        try {
            val json = JSONObject(configJson)
            var videoChanged = false

            if (json.has("requestedMaxSize")) {
                val nextMax = json.optInt("requestedMaxSize", requestedMaxSize).coerceIn(360, 2160)
                if (nextMax != requestedMaxSize) {
                    requestedMaxSize = nextMax
                    videoChanged = true
                }
            }
            if (json.has("requestedFps")) {
                val nextFps = json.optInt("requestedFps", requestedFps).coerceIn(15, 120)
                if (nextFps != requestedFps) {
                    requestedFps = nextFps
                    videoChanged = true
                }
            }
            if (json.has("requestedBitrate")) {
                val nextBr = json.optInt("requestedBitrate", requestedBitrate).coerceIn(1_000_000, 30_000_000)
                if (nextBr != requestedBitrate) {
                    requestedBitrate = nextBr
                    videoChanged = true
                }
            }
            if (json.has("requestedCodec")) {
                val nextCodec = if (json.optString("requestedCodec") == "h265") {
                    VideoCodecType.H265
                } else {
                    VideoCodecType.H264
                }
                if (nextCodec != requestedCodec) {
                    requestedCodec = nextCodec
                    videoChanged = true
                }
            }
            if (json.has("audioEnabled")) {
                val nextAudio = json.optBoolean("audioEnabled", audioRequested)
                if (nextAudio != audioRequested) {
                    audioRequested = nextAudio
                    mediaProjection?.let { proj ->
                        mainHandler.post {
                            if (audioRequested) maybeStartAudioCapture(proj) else {
                                audioEncoder?.stop()
                                audioEncoder = null
                            }
                            _uiState.value = _uiState.value.copy(audioEnabled = audioEncoder != null)
                        }
                    }
                }
            }

            if (videoChanged) {
                mainHandler.post { handleOrientationOrConfigChange(orientationChanged = false) }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Ignoring malformed stream config JSON: $configJson", t)
        }
    }

    override fun onKeyframeRequested() {
        videoEncoder?.requestSyncFrame()
    }

    override fun onControlPacket(packet: Packet) {
        controlExecutor?.execute(packet)
    }

    override fun buildHelloPayload(): ByteArray {
        val spec = videoEncoder?.currentSpec ?: buildCurrentVideoSpec()
        val appVer = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0"
        } catch (_: Throwable) {
            "1.0.0"
        }
        val obj = JSONObject().apply {
            put("protocolVersion", 1)
            put("appVersion", appVer)
            put("platform", "android")
            put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            put("osVersion", Build.VERSION.RELEASE)
            put("sdkInt", Build.VERSION.SDK_INT)
            put("videoWidth", spec.width)
            put("videoHeight", spec.height)
            put("rotation", getCurrentDisplayRotation())
            put("codec", spec.codec.wireName)
            put("audioSupported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
            put("accessibilityEnabled", MirrorAccessibilityService.isEnabled())
        }
        return obj.toString().toByteArray(Charsets.UTF_8)
    }

    override fun getCachedVideoConfig(): Pair<ByteArray, Boolean>? {
        val cfg = videoEncoder?.lastCodecConfig ?: return null
        val isHevc = videoEncoder?.currentSpec?.codec == VideoCodecType.H265
        return Pair(cfg, isHevc)
    }

    override fun getCachedAudioConfig(): ByteArray? = audioEncoder?.lastAudioConfig

    companion object {
        private const val TAG = "MirrorForegroundService"
        private const val CHANNEL_ID = "device_connect_mirror"
        private const val NOTIFICATION_ID = 27183

        const val ACTION_START = "com.deviceconnect.mirror.ACTION_START"
        const val ACTION_STOP = "com.deviceconnect.mirror.ACTION_STOP"
        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"
        const val EXTRA_AUDIO_ENABLED = "extra_audio_enabled"
        const val EXTRA_USE_HEVC = "extra_use_hevc"
        const val EXTRA_USB_ACCESSORY = "extra_usb_accessory"

        private val _uiState = MutableStateFlow(MirrorUiState())
        val uiState: StateFlow<MirrorUiState> = _uiState.asStateFlow()
    }
}
