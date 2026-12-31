package com.deviceconnect.mirror.capture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoStreamSpecTest {

    @Test
    fun `scales portrait 1440x3120 down to max 1080 and aligns to multiples of 16`() {
        val (w, h) = VideoStreamSpec.computeAlignedDimensions(1440, 3120, 1080)
        assertEquals(0, w % 16)
        assertEquals(0, h % 16)
        assertTrue(h <= 1088)
        assertEquals(496, w)
        assertEquals(1088, h)
    }

    @Test
    fun `scales landscape 2400x1080 down to max 1280 preserving orientation`() {
        val (w, h) = VideoStreamSpec.computeAlignedDimensions(2400, 1080, 1280)
        assertEquals(0, w % 16)
        assertEquals(0, h % 16)
        assertTrue(w > h)
        assertEquals(1280, w)
        assertEquals(576, h)
    }

    @Test
    fun `keeps native resolution when already under maxSize`() {
        val (w, h) = VideoStreamSpec.computeAlignedDimensions(720, 1280, 1920)
        assertEquals(720, w)
        assertEquals(1280, h)
    }
}
