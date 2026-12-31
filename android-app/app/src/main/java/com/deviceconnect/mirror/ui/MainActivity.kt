package com.deviceconnect.mirror.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.hardware.usb.UsbAccessory
import android.hardware.usb.UsbManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.animation.OvershootInterpolator
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.deviceconnect.mirror.R
import com.deviceconnect.mirror.capture.VideoCodecType
import com.deviceconnect.mirror.control.MirrorAccessibilityService
import com.deviceconnect.mirror.databinding.ActivityMainBinding
import com.deviceconnect.mirror.databinding.BottomSheetOptionsBinding
import com.deviceconnect.mirror.network.DiscoveryBeacon
import com.deviceconnect.mirror.service.MirrorForegroundService
import com.deviceconnect.mirror.service.MirrorUiState
import com.google.android.material.bottomsheet.BottomSheetDialog
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var usbManager: UsbManager
    private val mainHandler = Handler(Looper.getMainLooper())

    private var pendingAccessory: UsbAccessory? = null
    private var audioEnabledPref = true
    private var useHevcPref = false
    private var currentIpRaw: String = ""
    private var lastLiveVisual = false

    private val usbPermissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != ACTION_USB_PERMISSION) return
            val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
            val accessory = extractAccessory(intent)
            if (granted && accessory != null) {
                pendingAccessory = accessory
                ensurePermissionsAndStart()
            }
        }
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        requestScreenCapture()
    }

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val serviceIntent = Intent(this, MirrorForegroundService::class.java).apply {
                action = MirrorForegroundService.ACTION_START
                putExtra(MirrorForegroundService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(MirrorForegroundService.EXTRA_RESULT_DATA, result.data)
                putExtra(MirrorForegroundService.EXTRA_AUDIO_ENABLED, audioEnabledPref)
                putExtra(MirrorForegroundService.EXTRA_USE_HEVC, useHevcPref)
                pendingAccessory?.let {
                    putExtra(MirrorForegroundService.EXTRA_USB_ACCESSORY, it)
                }
            }
            ContextCompat.startForegroundService(this, serviceIntent)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        applySafeAreaInsets(binding.contentContainer)

        usbManager = getSystemService(Context.USB_SERVICE) as UsbManager

        ContextCompat.registerReceiver(
            this,
            usbPermissionReceiver,
            IntentFilter(ACTION_USB_PERMISSION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )

        setupTactilePress(binding.btnPowerOrb, 0.92f)
        setupTactilePress(binding.cardAudio, 0.97f)
        setupTactilePress(binding.cardControl, 0.97f)

        binding.btnPowerOrb.setOnClickListener { view ->
            view.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            if (MirrorForegroundService.uiState.value.running) {
                val stopIntent = Intent(this, MirrorForegroundService::class.java)
                    .setAction(MirrorForegroundService.ACTION_STOP)
                startService(stopIntent)
            } else {
                val attached = usbManager.accessoryList?.firstOrNull()
                if (attached != null) {
                    connectAccessory(attached)
                } else {
                    pendingAccessory = null
                    ensurePermissionsAndStart()
                }
            }
        }

        binding.cardAudio.setOnClickListener { view ->
            view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
            if (MirrorForegroundService.uiState.value.running) {
                Toast.makeText(this, "Dừng chiếu để thay đổi cài đặt âm thanh", Toast.LENGTH_SHORT)
                    .show()
                return@setOnClickListener
            }
            audioEnabledPref = !audioEnabledPref
            updateAudioTile(audioEnabledPref, false)
        }

        binding.cardControl.setOnClickListener { view ->
            view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }

        binding.btnOptions.setOnClickListener { view ->
            view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
            showOptionsBottomSheet()
        }

        binding.btnCopyIp.setOnClickListener { view ->
            view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
            copyCurrentIpWithMorph()
        }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                MirrorForegroundService.uiState.collect { state ->
                    renderState(state)
                }
            }
        }

        refreshNetworkAddress()
        updateAudioTile(audioEnabledPref, false)
        handleIncomingUsbIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingUsbIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        refreshNetworkAddress()
        updateControlTile()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        try {
            unregisterReceiver(usbPermissionReceiver)
        } catch (_: Throwable) {
        }
        super.onDestroy()
    }

    /**
     * Preserves the view's base XML padding (24dp left/right, 14dp top, 24dp bottom)
     * and adds system bar + display cutout insets cleanly on top.
     */
    private fun applySafeAreaInsets(target: View) {
        val baseStart = target.paddingStart
        val baseTop = target.paddingTop
        val baseEnd = target.paddingEnd
        val baseBottom = target.paddingBottom

        ViewCompat.setOnApplyWindowInsetsListener(target) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            view.setPaddingRelative(
                baseStart + bars.left,
                baseTop + bars.top,
                baseEnd + bars.right,
                baseBottom + bars.bottom,
            )
            insets
        }
        ViewCompat.requestApplyInsets(target)
    }

    private fun renderState(state: MirrorUiState) {
        val isActive = state.running
        val isLive = state.running && state.clientConnected

        // 1. Ambient soft emerald background + Radar ripples + Orbital ring
        binding.ambientGlowView.setLive(isActive, animate = lastLiveVisual != isActive)
        binding.radarOrbitView.setLive(isActive)
        lastLiveVisual = isActive

        // 2. Power Orb visual morph + tinted emerald shadow when live
        if (isActive) {
            binding.btnPowerOrb.setBackgroundResource(R.drawable.bg_orb_live)
            val darkFg = ContextCompat.getColor(this, R.color.accent_emerald_dark)
            binding.powerIcon.setColorFilter(darkFg)
            binding.powerLabel.setTextColor(darkFg)
            binding.powerLabel.setText(R.string.action_stop_mirror)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                binding.btnPowerOrb.outlineAmbientShadowColor = Color.parseColor("#10B981")
                binding.btnPowerOrb.outlineSpotShadowColor = Color.parseColor("#34D399")
            }
        } else {
            binding.btnPowerOrb.setBackgroundResource(R.drawable.bg_orb_idle)
            val lightFg = ContextCompat.getColor(this, R.color.text_primary)
            binding.powerIcon.setColorFilter(lightFg)
            binding.powerLabel.setTextColor(lightFg)
            binding.powerLabel.setText(R.string.action_start_mirror)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                binding.btnPowerOrb.outlineAmbientShadowColor = Color.BLACK
                binding.btnPowerOrb.outlineSpotShadowColor = Color.BLACK
            }
        }

        // 3. Soft emerald tint on cards & hairline divider while active
        val cardBg = if (isActive) R.drawable.bg_card_live else R.drawable.bg_card_idle
        binding.infoCard.setBackgroundResource(cardBg)
        binding.cardAudio.setBackgroundResource(cardBg)
        binding.cardControl.setBackgroundResource(cardBg)
        binding.infoDivider.setBackgroundColor(
            Color.parseColor(if (isActive) "#2634D399" else "#14FFFFFF"),
        )
        binding.addressLabel.setTextColor(
            Color.parseColor(if (isActive) "#86EFAC" else "#64748B"),
        )

        // 4. Header Pill & Main Status
        when {
            state.lastError != null -> {
                binding.statusPill.setBackgroundResource(R.drawable.bg_pill_idle)
                binding.statusPillText.text = "Lỗi"
                binding.statusPillText.setTextColor(ContextCompat.getColor(this, R.color.accent_crimson))
                binding.statusTitle.text = state.lastError
            }
            isLive -> {
                binding.statusPill.setBackgroundResource(R.drawable.bg_pill_live)
                binding.statusPillText.setText(R.string.pill_live)
                binding.statusPillText.setTextColor(ContextCompat.getColor(this, R.color.accent_emerald_light))
                binding.statusTitle.setText(R.string.status_streaming)
            }
            isActive -> {
                binding.statusPill.setBackgroundResource(R.drawable.bg_pill_live)
                binding.statusPillText.setText(R.string.pill_waiting)
                binding.statusPillText.setTextColor(ContextCompat.getColor(this, R.color.accent_emerald_light))
                binding.statusTitle.setText(R.string.status_waiting)
            }
            else -> {
                binding.statusPill.setBackgroundResource(R.drawable.bg_pill_idle)
                binding.statusPillText.setText(R.string.pill_ready)
                binding.statusPillText.setTextColor(ContextCompat.getColor(this, R.color.text_secondary))
                binding.statusTitle.setText(R.string.status_idle)
            }
        }

        binding.statusPillDot.alpha = if (isActive) 1f else 0.35f

        // 5. Stream spec + Address + Live Equalizer
        val dims = if (state.width > 0) "${state.width}×${state.height}" else "1080p"
        val activeAudio = if (isActive) state.audioEnabled else audioEnabledPref
        val activeCodec = if (isActive) {
            if (state.codec == VideoCodecType.H265) "H.265" else "H.264"
        } else {
            if (useHevcPref) "H.265" else "H.264"
        }
        binding.streamSpecLeft.text = "$dims · ${state.fps} FPS"
        binding.streamSpecRight.text = if (activeAudio) "$activeCodec · Âm thanh" else "$activeCodec · Tắt tiếng"

        updateAudioTile(activeAudio, isActive)
        refreshNetworkAddress(isActive)
    }

    private fun updateAudioTile(enabled: Boolean, live: Boolean) {
        binding.equalizerView.setState(enabled, live)
        binding.audioIconBox.setBackgroundResource(
            if (enabled) R.drawable.bg_icon_badge_emerald else R.drawable.bg_icon_badge_neutral,
        )
        binding.audioStateText.setBackgroundResource(
            if (enabled) R.drawable.bg_badge_chip_emerald else R.drawable.bg_badge_chip_neutral,
        )
        binding.audioStateText.setText(if (enabled) R.string.state_on else R.string.state_off)
        binding.audioStateText.setTextColor(
            ContextCompat.getColor(
                this,
                if (enabled) R.color.accent_emerald_light else R.color.text_muted,
            ),
        )
    }

    private fun updateControlTile() {
        val enabled = MirrorAccessibilityService.isEnabled()
        val color = ContextCompat.getColor(
            this,
            if (enabled) R.color.accent_emerald_light else R.color.accent_amber,
        )
        binding.controlIconBox.setBackgroundResource(
            if (enabled) R.drawable.bg_icon_badge_emerald else R.drawable.bg_icon_badge_amber,
        )
        binding.controlStateText.setBackgroundResource(
            if (enabled) R.drawable.bg_badge_chip_emerald else R.drawable.bg_badge_chip_amber,
        )
        binding.controlStateText.setText(
            if (enabled) R.string.state_granted else R.string.state_grant_needed,
        )
        binding.controlStateText.setTextColor(color)
        binding.controlIcon.setColorFilter(color)
    }

    private fun refreshNetworkAddress(isActive: Boolean = MirrorForegroundService.uiState.value.running) {
        val ep = DiscoveryBeacon.findActiveEndpoints().firstOrNull()
        if (ep != null) {
            currentIpRaw = ep.ip
            binding.addressText.text = ep.ip
            binding.transportChip.visibility = View.VISIBLE
            binding.transportChip.text = if (ep.isUsbTether) "USB" else "Wi-Fi"
            binding.transportChip.setBackgroundResource(
                if (isActive) R.drawable.bg_badge_chip_emerald else R.drawable.bg_badge_chip_neutral,
            )
            binding.transportChip.setTextColor(
                ContextCompat.getColor(
                    this,
                    if (isActive) R.color.accent_emerald_light else R.color.text_secondary,
                ),
            )
        } else {
            currentIpRaw = ""
            binding.addressText.text = "Cắm USB hoặc bật Wi-Fi"
            binding.transportChip.visibility = View.GONE
        }
    }

    private fun copyCurrentIpWithMorph() {
        if (currentIpRaw.isEmpty()) {
            refreshNetworkAddress()
            if (currentIpRaw.isEmpty()) {
                Toast.makeText(this, "Chưa có địa chỉ IP mạng", Toast.LENGTH_SHORT).show()
                return
            }
        }
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("DeviceConnectIP", currentIpRaw))
        Toast.makeText(this, getString(R.string.copied_ip), Toast.LENGTH_SHORT).show()

        // Morph Copy icon -> Emerald Checkmark with spring pop
        binding.btnCopyIp.setImageResource(R.drawable.ic_check)
        binding.btnCopyIp.clearColorFilter()
        binding.btnCopyIp.scaleX = 0.65f
        binding.btnCopyIp.scaleY = 0.65f
        binding.btnCopyIp.animate()
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(260L)
            .setInterpolator(OvershootInterpolator(2.2f))
            .start()

        mainHandler.removeCallbacksAndMessages(COPY_TOKEN)
        mainHandler.postAtTime(
            {
                binding.btnCopyIp.setImageResource(R.drawable.ic_copy)
                binding.btnCopyIp.setColorFilter(ContextCompat.getColor(this, R.color.text_primary))
            },
            COPY_TOKEN,
            android.os.SystemClock.uptimeMillis() + 1400L,
        )
    }

    private fun showOptionsBottomSheet() {
        val dialog = BottomSheetDialog(this, R.style.Theme_DeviceConnect_BottomSheet)
        val sheetBinding = BottomSheetOptionsBinding.inflate(layoutInflater)
        dialog.setContentView(sheetBinding.root)

        val baseBottom = sheetBinding.sheetContainer.paddingBottom
        ViewCompat.setOnApplyWindowInsetsListener(sheetBinding.sheetContainer) { view, insets ->
            val nav = insets.getInsets(WindowInsetsCompat.Type.navigationBars())
            view.setPaddingRelative(
                view.paddingStart,
                view.paddingTop,
                view.paddingEnd,
                baseBottom + nav.bottom,
            )
            insets
        }

        val running = MirrorForegroundService.uiState.value.running
        sheetBinding.sheetSwitchHevc.isChecked = useHevcPref
        sheetBinding.sheetSwitchHevc.isEnabled = !running
        sheetBinding.sheetSwitchHevc.setOnCheckedChangeListener { _, checked ->
            useHevcPref = checked
            renderState(MirrorForegroundService.uiState.value)
        }

        sheetBinding.btnSheetAccessibility.setOnClickListener {
            dialog.dismiss()
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }

        sheetBinding.btnSheetDone.setOnClickListener {
            dialog.dismiss()
        }

        val appVer = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0"
        } catch (_: Throwable) {
            "1.0.0"
        }
        sheetBinding.sheetVersionText.text = "Device Connect v$appVer · Protocol v1"

        dialog.show()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupTactilePress(view: View, downScale: Float) {
        view.setOnTouchListener { v, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    v.animate()
                        .scaleX(downScale)
                        .scaleY(downScale)
                        .setDuration(110L)
                        .start()
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    v.animate()
                        .scaleX(1f)
                        .scaleY(1f)
                        .setDuration(240L)
                        .setInterpolator(OvershootInterpolator(1.6f))
                        .start()
                }
            }
            false
        }
    }

    private fun handleIncomingUsbIntent(intent: Intent?) {
        if (MirrorForegroundService.uiState.value.running) return
        val fromIntent = intent?.let { extractAccessory(it) }
        val accessory = fromIntent ?: usbManager.accessoryList?.firstOrNull() ?: return
        connectAccessory(accessory)
    }

    private fun connectAccessory(accessory: UsbAccessory) {
        if (usbManager.hasPermission(accessory)) {
            pendingAccessory = accessory
            ensurePermissionsAndStart()
        } else {
            val pi = PendingIntent.getBroadcast(
                this,
                0,
                Intent(ACTION_USB_PERMISSION).setPackage(packageName),
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            usbManager.requestPermission(accessory, pi)
        }
    }

    private fun extractAccessory(intent: Intent): UsbAccessory? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(UsbManager.EXTRA_ACCESSORY, UsbAccessory::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(UsbManager.EXTRA_ACCESSORY)
        }
    }

    private fun ensurePermissionsAndStart() {
        val needed = mutableListOf<String>()
        if (audioEnabledPref &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
        ) {
            needed += Manifest.permission.RECORD_AUDIO
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed += Manifest.permission.POST_NOTIFICATIONS
        }

        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        } else {
            requestScreenCapture()
        }
    }

    private fun requestScreenCapture() {
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        projectionLauncher.launch(manager.createScreenCaptureIntent())
    }

    companion object {
        private const val ACTION_USB_PERMISSION = "com.deviceconnect.mirror.USB_ACCESSORY_PERMISSION"
        private val COPY_TOKEN = Any()
    }
}
