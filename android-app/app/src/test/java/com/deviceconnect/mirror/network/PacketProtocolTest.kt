package com.deviceconnect.mirror.network

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder

class PacketProtocolTest {

    @Test
    fun `matches golden heartbeat test vector from protocol v1 spec`() {
        val timestampMs = 1_700_000_000_000L
        val payload = ByteBuffer.allocate(8)
            .order(ByteOrder.BIG_ENDIAN)
            .putLong(timestampMs)
            .array()

        val encoded = PacketProtocol.encodePacket(
            Packet(
                type = PacketType.HEARTBEAT,
                flags = PacketFlags.NONE,
                ptsUs = 0L,
                payload = payload,
            ),
        )

        val expected = byteArrayOf(
            0x55, 0x4D, 0xFF.toByte(), 0x00,
            0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x08,
            0x00, 0x00, 0x01, 0x8B.toByte(), 0xCF.toByte(), 0xE5.toByte(), 0x68, 0x00,
        )

        assertArrayEquals(expected, encoded)

        val decoded = PacketProtocol.decodePacket(encoded)
        assertEquals(PacketType.HEARTBEAT, decoded.type)
        assertEquals(PacketFlags.NONE, decoded.flags)
        assertEquals(0L, decoded.ptsUs)
        assertArrayEquals(payload, decoded.payload)
    }

    @Test
    fun `round trips touch control binary payload with clamping`() {
        val original = TouchControlEvent(
            action = TouchAction.MOVE,
            pointerId = 1,
            xNorm = 0.42f,
            yNorm = 0.875f,
            pressure = 0.9f,
        )
        val encoded = PacketProtocol.encodeTouchEvent(original)
        assertEquals(14, encoded.size)

        val parsed = PacketProtocol.parseTouchEvent(encoded)
        assertEquals(original.action, parsed.action)
        assertEquals(original.pointerId, parsed.pointerId)
        assertEquals(original.xNorm, parsed.xNorm, 0.0001f)
        assertEquals(original.yNorm, parsed.yNorm, 0.0001f)
        assertEquals(original.pressure, parsed.pressure, 0.0001f)
    }

    @Test(expected = IOException::class)
    fun `rejects invalid magic bytes`() {
        val badHeader = ByteArray(16)
        badHeader[0] = 0x12
        badHeader[1] = 0x34
        PacketProtocol.decodePacket(badHeader)
    }
}
