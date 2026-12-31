package com.deviceconnect.mirror.ui.views

import android.animation.ArgbEvaluator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.util.AttributeSet
import android.view.View
import android.view.animation.DecelerateInterpolator
import kotlin.math.max
import kotlin.math.sin

/**
 * Full-screen ambient background view that smoothly crossfades from obsidian (#0B0D10)
 * to a soft emerald-tinted dark canvas (#071914) with a gently breathing radial glow
 * when mirroring is active.
 */
class AmbientGlowView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0,
) : View(context, attrs, defStyleAttr) {

    private val idleBgColor = Color.parseColor("#0B0D10")
    private val liveBgColor = Color.parseColor("#071914")
    private val argbEvaluator = ArgbEvaluator()

    private val bgPaint = Paint().apply { color = idleBgColor }
    private val centerGlowPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val topGlowPaint = Paint(Paint.ANTI_ALIAS_FLAG)

    private var liveFraction = 0f
    private var breathePhase = 0f
    private var isLive = false

    private var transitionAnimator: ValueAnimator? = null
    private var breatheAnimator: ValueAnimator? = null

    fun setLive(live: Boolean, animate: Boolean = true) {
        if (isLive == live && animate) return
        isLive = live

        transitionAnimator?.cancel()
        val target = if (live) 1f else 0f
        if (!animate) {
            liveFraction = target
            updateBgColor()
            invalidate()
        } else {
            transitionAnimator = ValueAnimator.ofFloat(liveFraction, target).apply {
                duration = 650L
                interpolator = DecelerateInterpolator(2.2f)
                addUpdateListener {
                    liveFraction = it.animatedValue as Float
                    updateBgColor()
                    invalidate()
                }
                start()
            }
        }

        if (live) {
            startBreathe()
        } else {
            stopBreathe()
        }
    }

    private fun startBreathe() {
        if (breatheAnimator?.isRunning == true) return
        breatheAnimator = ValueAnimator.ofFloat(0f, (Math.PI * 2.0).toFloat()).apply {
            duration = 4200L
            repeatCount = ValueAnimator.INFINITE
            addUpdateListener {
                breathePhase = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    private fun stopBreathe() {
        breatheAnimator?.cancel()
        breatheAnimator = null
    }

    private fun updateBgColor() {
        bgPaint.color = argbEvaluator.evaluate(liveFraction, idleBgColor, liveBgColor) as Int
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w <= 0 || h <= 0) return

        val centerRadius = max(w, h) * 0.56f
        centerGlowPaint.shader = RadialGradient(
            w * 0.5f,
            h * 0.40f,
            centerRadius,
            intArrayOf(
                Color.argb(82, 16, 185, 129),
                Color.argb(26, 16, 185, 129),
                Color.TRANSPARENT,
            ),
            floatArrayOf(0f, 0.48f, 1f),
            Shader.TileMode.CLAMP,
        )

        topGlowPaint.shader = RadialGradient(
            w * 0.5f,
            0f,
            w * 0.85f,
            intArrayOf(
                Color.argb(40, 52, 211, 153),
                Color.TRANSPARENT,
            ),
            floatArrayOf(0f, 1f),
            Shader.TileMode.CLAMP,
        )
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), bgPaint)

        if (liveFraction > 0.005f) {
            val pulse = 0.90f + 0.10f * ((sin(breathePhase.toDouble()).toFloat() + 1f) * 0.5f)
            val alpha = (255f * liveFraction * pulse).toInt().coerceIn(0, 255)
            centerGlowPaint.alpha = alpha
            topGlowPaint.alpha = alpha

            canvas.save()
            val scale = 0.92f + 0.08f * liveFraction * pulse
            canvas.scale(scale, scale, width * 0.5f, height * 0.40f)
            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), centerGlowPaint)
            canvas.restore()

            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), topGlowPaint)
        }
    }

    override fun onDetachedFromWindow() {
        transitionAnimator?.cancel()
        stopBreathe()
        super.onDetachedFromWindow()
    }
}
