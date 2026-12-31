package com.deviceconnect.mirror.ui.views

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.util.AttributeSet
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import kotlin.math.min

/**
 * Draws subtle architectural idle guide rings around the central power orb,
 * transitioning smoothly into 3 staggered concentric sonar ripples and a rotating
 * dashed emerald orbital arc while screen mirroring is active.
 */
class RadarOrbitView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0,
) : View(context, attrs, defStyleAttr) {

    private val density = resources.displayMetrics.density

    private val guidePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1f * density
        color = Color.WHITE
    }

    private val ripplePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.5f * density
        color = Color.rgb(52, 211, 153)
    }

    private val orbitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.8f * density
        strokeCap = Paint.Cap.ROUND
        color = Color.rgb(52, 211, 153)
        pathEffect = DashPathEffect(
            floatArrayOf(34f * density, 22f * density, 12f * density, 22f * density),
            0f,
        )
    }

    private var liveAlpha = 0f
    private var rippleCycle = 0f
    private var orbitAngle = 0f
    private var isLive = false

    private var alphaAnimator: ValueAnimator? = null
    private var rippleAnimator: ValueAnimator? = null
    private var orbitAnimator: ValueAnimator? = null

    fun setLive(live: Boolean) {
        if (isLive == live) return
        isLive = live

        alphaAnimator?.cancel()
        alphaAnimator = ValueAnimator.ofFloat(liveAlpha, if (live) 1f else 0f).apply {
            duration = 420L
            interpolator = DecelerateInterpolator()
            addUpdateListener {
                liveAlpha = it.animatedValue as Float
                if (liveAlpha <= 0.01f && !isLive) {
                    stopLoops()
                }
                invalidate()
            }
            start()
        }

        if (live) {
            startLoops()
        }
    }

    private fun startLoops() {
        if (rippleAnimator?.isRunning != true) {
            rippleAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 2700L
                repeatCount = ValueAnimator.INFINITE
                interpolator = LinearInterpolator()
                addUpdateListener {
                    rippleCycle = it.animatedValue as Float
                    invalidate()
                }
                start()
            }
        }
        if (orbitAnimator?.isRunning != true) {
            orbitAnimator = ValueAnimator.ofFloat(0f, 360f).apply {
                duration = 8000L
                repeatCount = ValueAnimator.INFINITE
                interpolator = LinearInterpolator()
                addUpdateListener {
                    orbitAngle = it.animatedValue as Float
                    invalidate()
                }
                start()
            }
        }
    }

    private fun stopLoops() {
        rippleAnimator?.cancel()
        rippleAnimator = null
        orbitAnimator?.cancel()
        orbitAnimator = null
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)

        val cx = width * 0.5f
        val cy = height * 0.5f
        val maxRadius = min(width, height) * 0.48f
        val baseRadius = 68f * density // Matches 136dp power orb radius

        // Subtle static architectural rings when idle so the hero orb feels anchored
        val idleStrength = (1f - liveAlpha).coerceIn(0f, 1f)
        if (idleStrength > 0.01f) {
            guidePaint.alpha = (20f * idleStrength).toInt()
            canvas.drawCircle(cx, cy, baseRadius + 15f * density, guidePaint)
            guidePaint.alpha = (10f * idleStrength).toInt()
            canvas.drawCircle(cx, cy, baseRadius + 36f * density, guidePaint)
        }

        if (liveAlpha <= 0.01f) return

        // 3 staggered concentric sonar ripples
        for (i in 0 until 3) {
            val phase = (rippleCycle + i / 3f) % 1f
            val eased = 1f - (1f - phase) * (1f - phase)
            val radius = baseRadius + (maxRadius - baseRadius) * eased
            val alpha = ((1f - phase) * 0.55f * liveAlpha * 255f).toInt().coerceIn(0, 255)
            ripplePaint.alpha = alpha
            canvas.drawCircle(cx, cy, radius, ripplePaint)
        }

        // Rotating orbital arc closely hugging the orb
        val orbitRadius = baseRadius + 9f * density
        orbitPaint.alpha = (0.55f * liveAlpha * 255f).toInt().coerceIn(0, 255)
        canvas.save()
        canvas.rotate(orbitAngle, cx, cy)
        canvas.drawCircle(cx, cy, orbitRadius, orbitPaint)
        canvas.restore()
    }

    override fun onDetachedFromWindow() {
        alphaAnimator?.cancel()
        stopLoops()
        super.onDetachedFromWindow()
    }
}
