package com.deviceconnect.mirror.ui

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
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
            }
            ContextCompat.startForegroundService(this, serviceIntent)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.btnToggleMirror.setOnClickListener {
            if (MirrorForegroundService.uiState.value.running) {
                val stopIntent = Intent(this, MirrorForegroundService::class.java)
                    .setAction(MirrorForegroundService.ACTION_STOP)
                startService(stopIntent)
            } else {
                ensurePermissionsAndStart()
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
                        "127.0.0.1:27183 • ${state.codec.wireName.uppercase()} • $dims @ ${state.fps}fps • $audioTag"
                    binding.switchAudio.isEnabled = !state.running
                    binding.switchHevc.isEnabled = !state.running
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        val enabled = MirrorAccessibilityService.isEnabled()
        binding.accessibilityStatus.text = if (enabled) {
            "Accessibility Fallback: Enabled"
        } else {
            "Accessibility Fallback: Disabled (ADB USB input works without it)"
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
}
