package com.deviceconnect.mirror.ui.views

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.util.AttributeSet
import android.view.View
import android.view.animation.LinearInterpolator
import kotlin.math.sin

/**
 * 3-bar live audio equalizer indicator that animates organically while
 * audio streaming is active and settles gracefully when muted or idle.
 */
class EqualizerBarsView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0,
) : View(context, attrs, defStyleAttr) {

    private val density = resources.displayMetrics.density
    private val activeColor = Color.rgb(52, 211, 153)
    private val mutedColor = Color.rgb(100, 116, 139)

    private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = activeColor
        style = Paint.Style.FILL
    }

    private var phase = 0f
    private var animator: ValueAnimator? = null
    private var audioEnabled = true
    private var animating = false

    fun setState(enabled: Boolean, live: Boolean) {
        audioEnabled = enabled
        barPaint.color = if (enabled) activeColor else mutedColor
        val shouldAnimate = enabled && live
        if (shouldAnimate == animating) {
            invalidate()
            return
        }
        animating = shouldAnimate
        if (shouldAnimate) {
            animator = ValueAnimator.ofFloat(0f, (Math.PI * 2.0).toFloat()).apply {
                duration = 1200L
                repeatCount = ValueAnimator.INFINITE
                interpolator = LinearInterpolator()
                addUpdateListener {
                    phase = it.animatedValue as Float
                    invalidate()
                }
                start()
            }
        } else {
            animator?.cancel()
            animator = null
            invalidate()
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val barW = 2.8f * density
        val gap = 2.6f * density
        val totalW = barW * 3f + gap * 2f
        val startX = (width - totalW) * 0.5f
        val maxH = height.toFloat().coerceAtLeast(12f * density)
        val radius = barW * 0.5f

        val heights = if (animating) {
            floatArrayOf(
                0.35f + 0.55f * ((sin(phase * 1.0 + 0.0).toFloat() + 1f) * 0.5f),
                0.45f + 0.55f * ((sin(phase * 1.4 + 1.3).toFloat() + 1f) * 0.5f),
                0.30f + 0.60f * ((sin(phase * 1.15 + 2.6).toFloat() + 1f) * 0.5f),
            )
        } else if (audioEnabled) {
            floatArrayOf(0.55f, 0.92f, 0.68f)
        } else {
            floatArrayOf(0.28f, 0.28f, 0.28f)
        }

        for (i in 0 until 3) {
            val left = startX + i * (barW + gap)
            val barH = maxH * heights[i]
            val top = maxH - barH
            canvas.drawRoundRect(left, top, left + barW, maxH, radius, radius, barPaint)
        }
    }

    override fun onDetachedFromWindow() {
        animator?.cancel()
        animator = null
        super.onDetachedFromWindow()
    }
}
