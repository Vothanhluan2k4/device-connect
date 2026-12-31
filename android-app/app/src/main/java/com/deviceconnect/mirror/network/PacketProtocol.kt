package com.deviceconnect.mirror.network

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder

object PacketType {
    const val HELLO: Byte = 0x01
    const val VIDEO_CONFIG: Byte = 0x02
    const val VIDEO_FRAME: Byte = 0x03
    const val AUDIO_CONFIG: Byte = 0x04
    const val AUDIO_FRAME: Byte = 0x05
    const val STREAM_CONFIG: Byte = 0x06
    const val REQUEST_KEYFRAME: Byte = 0x07

    const val CONTROL_TOUCH: Byte = 0x10
    const val CONTROL_KEY: Byte = 0x11
    const val CONTROL_SCROLL: Byte = 0x12
    const val CONTROL_TEXT: Byte = 0x13
    const val CONTROL_SYSTEM: Byte = 0x14
    const val CLIPBOARD_SYNC: Byte = 0x15

    const val HEARTBEAT: Byte = 0xFF.toByte()
}

object PacketFlags {
    const val NONE: Byte = 0x00
    const val KEYFRAME: Byte = 0x01
    const val ORIENTATION_CHANGED: Byte = 0x02
    const val CODEC_HEVC: Byte = 0x04
    const val ACK: Byte = 0x08
}

object TouchAction {
    const val DOWN: Int = 0
    const val MOVE: Int = 1
    const val UP: Int = 2
    const val CANCEL: Int = 3
}

object SystemAction {
    const val BACK: Int = 0x01
    const val HOME: Int = 0x02
    const val RECENTS: Int = 0x03
    const val NOTIFICATIONS: Int = 0x04
    const val QUICK_SETTINGS: Int = 0x05
    const val POWER: Int = 0x06
    const val VOLUME_UP: Int = 0x07
    const val VOLUME_DOWN: Int = 0x08
    const val ROTATE: Int = 0x09
}

data class Packet(
    val type: Byte,
    val flags: Byte = PacketFlags.NONE,
    val ptsUs: Long = 0L,
    val payload: ByteArray = ByteArray(0),
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is Packet) return false
        return type == other.type &&
            flags == other.flags &&
            ptsUs == other.ptsUs &&
            payload.contentEquals(other.payload)
    }

    override fun hashCode(): Int {
        var result = type.toInt()
        result = 31 * result + flags.toInt()
        result = 31 * result + ptsUs.hashCode()
        result = 31 * result + payload.contentHashCode()
        return result
    }
}

data class TouchControlEvent(
    val action: Int,
    val pointerId: Int,
    val xNorm: Float,
    val yNorm: Float,
    val pressure: Float,
)

data class KeyControlEvent(
    val action: Int,
    val keyCode: Int,
    val metaState: Int,
)

data class ScrollControlEvent(
    val xNorm: Float,
    val yNorm: Float,
    val deltaX: Float,
    val deltaY: Float,
)

object PacketProtocol {
    const val MAGIC: Short = 0x554D // "UM"
    const val HEADER_SIZE: Int = 16
    const val MAX_PAYLOAD_SIZE: Int = 4 * 1024 * 1024 // 4 MiB
    const val DEFAULT_PORT: Int = 27183

    @Throws(IOException::class)
    fun writePacket(output: DataOutputStream, packet: Packet) {
        if (packet.payload.size > MAX_PAYLOAD_SIZE) {
            throw IOException("Payload exceeds max size: ${packet.payload.size}")
        }
        val header = ByteBuffer.allocate(HEADER_SIZE).order(ByteOrder.BIG_ENDIAN)
        header.putShort(MAGIC)
        header.put(packet.type)
        header.put(packet.flags)
        header.putLong(packet.ptsUs)
        header.putInt(packet.payload.size)
        output.write(header.array())
        if (packet.payload.isNotEmpty()) {
            output.write(packet.payload)
        }
        output.flush()
    }

    @Throws(IOException::class)
    fun readPacket(input: DataInputStream): Packet {
        val headerBytes = ByteArray(HEADER_SIZE)
        input.readFully(headerBytes)
        val header = ByteBuffer.wrap(headerBytes).order(ByteOrder.BIG_ENDIAN)
        val magic = header.short
        if (magic != MAGIC) {
            throw IOException(
                "Invalid protocol magic: 0x${(magic.toInt() and 0xFFFF).toString(16)}"
            )
        }
        val type = header.get()
        val flags = header.get()
        val ptsUs = header.long
        val length = header.int
        if (length < 0 || length > MAX_PAYLOAD_SIZE) {
            throw IOException("Invalid packet payload length: $length")
        }
        val payload = ByteArray(length)
        if (length > 0) {
            input.readFully(payload)
        }
        return Packet(type = type, flags = flags, ptsUs = ptsUs, payload = payload)
    }

    fun encodePacket(packet: Packet): ByteArray {
        val out = ByteArrayOutputStream(HEADER_SIZE + packet.payload.size)
        writePacket(DataOutputStream(out), packet)
        return out.toByteArray()
    }

    fun decodePacket(bytes: ByteArray): Packet {
        return readPacket(DataInputStream(ByteArrayInputStream(bytes)))
    }

    fun parseTouchEvent(payload: ByteArray): TouchControlEvent {
        require(payload.size == 14) { "Touch payload must be 14 bytes, got ${payload.size}" }
        val buf = ByteBuffer.wrap(payload).order(ByteOrder.BIG_ENDIAN)
        val action = buf.get().toInt() and 0xFF
        val pointerId = buf.get().toInt() and 0xFF
        val xNorm = buf.float.coerceIn(0f, 1f)
        val yNorm = buf.float.coerceIn(0f, 1f)
        val pressure = buf.float.coerceIn(0f, 1f)
        return TouchControlEvent(action, pointerId, xNorm, yNorm, pressure)
    }

    fun encodeTouchEvent(event: TouchControlEvent): ByteArray {
        val buf = ByteBuffer.allocate(14).order(ByteOrder.BIG_ENDIAN)
        buf.put(event.action.toByte())
        buf.put(event.pointerId.toByte())
        buf.putFloat(event.xNorm.coerceIn(0f, 1f))
        buf.putFloat(event.yNorm.coerceIn(0f, 1f))
        buf.putFloat(event.pressure.coerceIn(0f, 1f))
        return buf.array()
    }

    fun parseKeyEvent(payload: ByteArray): KeyControlEvent {
        require(payload.size == 10) { "Key payload must be 10 bytes, got ${payload.size}" }
        val buf = ByteBuffer.wrap(payload).order(ByteOrder.BIG_ENDIAN)
        val action = buf.get().toInt() and 0xFF
        buf.get() // reserved
        val keyCode = buf.int
        val metaState = buf.int
        return KeyControlEvent(action, keyCode, metaState)
    }

    fun parseScrollEvent(payload: ByteArray): ScrollControlEvent {
        require(payload.size == 16) { "Scroll payload must be 16 bytes, got ${payload.size}" }
        val buf = ByteBuffer.wrap(payload).order(ByteOrder.BIG_ENDIAN)
        val xNorm = buf.float.coerceIn(0f, 1f)
        val yNorm = buf.float.coerceIn(0f, 1f)
        val deltaX = buf.float
        val deltaY = buf.float
        return ScrollControlEvent(xNorm, yNorm, deltaX, deltaY)
    }
}
