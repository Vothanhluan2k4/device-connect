package com.deviceconnect.mirror.ui

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbAccessory
import android.hardware.usb.UsbManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.deviceconnect.mirror.R
import com.deviceconnect.mirror.control.MirrorAccessibilityService
import com.deviceconnect.mirror.databinding.ActivityMainBinding
import com.deviceconnect.mirror.service.MirrorForegroundService
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var usbManager: UsbManager
    private var pendingAccessory: UsbAccessory? = null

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
                putExtra(MirrorForegroundService.EXTRA_AUDIO_ENABLED, binding.switchAudio.isChecked)
                putExtra(MirrorForegroundService.EXTRA_USE_HEVC, binding.switchHevc.isChecked)
                pendingAccessory?.let {
                    putExtra(MirrorForegroundService.EXTRA_USB_ACCESSORY, it)
                }
            }
            ContextCompat.startForegroundService(this, serviceIntent)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        usbManager = getSystemService(Context.USB_SERVICE) as UsbManager

        ContextCompat.registerReceiver(
            this,
            usbPermissionReceiver,
            IntentFilter(ACTION_USB_PERMISSION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )

        binding.btnToggleMirror.setOnClickListener {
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

        binding.btnAccessibility.setOnClickListener {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                MirrorForegroundService.uiState.collect { state ->
                    binding.btnToggleMirror.setText(
                        if (state.running) R.string.action_stop_mirror else R.string.action_start_mirror,
                    )
                    binding.statusLabel.text = when {
                        state.lastError != null -> "Error: ${state.lastError}"
                        state.clientConnected -> getString(R.string.status_streaming)
                        state.running -> getString(R.string.status_waiting)
                        else -> getString(R.string.status_idle)
                    }
                    val audioTag = if (state.audioEnabled) "Opus 48kHz" else "No Audio"
                    val dims = if (state.width > 0) "${state.width}x${state.height}" else "Auto"
                    binding.telemetryLabel.text =
                        "${state.transportLabel} • ${state.codec.wireName.uppercase()} • $dims @ ${state.fps}fps • $audioTag"
                    binding.switchAudio.isEnabled = !state.running
                    binding.switchHevc.isEnabled = !state.running
                }
            }
        }

        // Auto-start prompt immediately when launched by plugging in the USB cable (AOA)
        handleIncomingUsbIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingUsbIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        val enabled = MirrorAccessibilityService.isEnabled()
        binding.accessibilityStatus.text = if (enabled) {
            "Touch/Keyboard Control (Accessibility): Enabled"
        } else {
            "Touch/Keyboard Control: Enable Accessibility for USB cable control without USB Debugging"
        }
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(usbPermissionReceiver)
        } catch (_: Throwable) {
        }
        super.onDestroy()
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
        if (binding.switchAudio.isChecked &&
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
    }
}
