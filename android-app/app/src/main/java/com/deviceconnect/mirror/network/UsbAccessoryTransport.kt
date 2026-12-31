package com.deviceconnect.mirror.network

import android.os.ParcelFileDescriptor
import android.util.Log
import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Android Open Accessory (AOA) USB Bulk transport.
 * Works over a standard USB charging/data cable WITHOUT enabling USB Debugging or ADB.
 *
 * Uses a 16 KiB buffered reader and chunked writer to satisfy Android `/dev/usb_accessory`
 * kernel bulk transfer alignment constraints.
 */
class UsbAccessoryTransport(
    private val pfd: ParcelFileDescriptor,
    private val listener: StreamServerListener,
) : StreamTransport {

    private val running = AtomicBoolean(false)
    private val priorityQueue = LinkedBlockingQueue<Packet>(64)
    private val mediaQueue = LinkedBlockingQueue<Packet>(MAX_MEDIA_QUEUE_DEPTH)

    @Volatile
    private var waitingForKeyframeAfterDrop = false

    private var writerThread: Thread? = null
    private var readerThread: Thread? = null

    override fun start() {
        if (!running.compareAndSet(false, true)) return
        priorityQueue.clear()
        mediaQueue.clear()
        waitingForKeyframeAfterDrop = false

        listener.onClientConnected("USB Accessory (No Debugging)")

        val fd = pfd.fileDescriptor
        val outputStream = FileOutputStream(fd)
        val inputStream = DataInputStream(BufferedInputStream(FileInputStream(fd), USB_BULK_BUFFER_SIZE))

        writerThread = Thread({
            try {
                writePacketChunked(
                    outputStream,
                    Packet(
                        type = PacketType.HELLO,
                        flags = PacketFlags.NONE,
                        payload = listener.buildHelloPayload(),
                    ),
                )
                listener.getCachedVideoConfig()?.let { (cfg, isHevc) ->
                    writePacketChunked(
                        outputStream,
                        Packet(
                            type = PacketType.VIDEO_CONFIG,
                            flags = if (isHevc) PacketFlags.CODEC_HEVC else PacketFlags.NONE,
                            payload = cfg,
                        ),
                    )
                }
                listener.getCachedAudioConfig()?.let { cfg ->
                    writePacketChunked(
                        outputStream,
                        Packet(type = PacketType.AUDIO_CONFIG, payload = cfg),
                    )
                }
                listener.onKeyframeRequested()

                while (running.get()) {
                    val next = priorityQueue.poll()
                        ?: mediaQueue.poll(15, TimeUnit.MILLISECONDS)
                        ?: continue
                    writePacketChunked(outputStream, next)
                }
            } catch (e: IOException) {
                if (running.get()) Log.i(TAG, "USB Accessory writer closed: ${e.message}")
            } finally {
                stopInternal()
            }
        }, "DeviceConnect-AoaWriter").apply { start() }

        readerThread = Thread({
            try {
                while (running.get()) {
                    val packet = PacketProtocol.readPacket(inputStream)
                    dispatchIncomingPacket(packet)
                }
            } catch (e: IOException) {
                if (running.get()) Log.i(TAG, "USB Accessory reader closed: ${e.message}")
            } finally {
                stopInternal()
            }
        }, "DeviceConnect-AoaReader").apply { start() }
    }

    override fun stop() {
        stopInternal()
    }

    override fun hasClient(): Boolean = running.get()

    override fun sendPriority(packet: Packet) {
        if (!running.get()) return
        if (!priorityQueue.offer(packet)) {
            priorityQueue.poll()
            priorityQueue.offer(packet)
        }
    }

    override fun sendVideoFrame(frameBytes: ByteArray, ptsUs: Long, isKeyFrame: Boolean, isHevc: Boolean) {
        if (!running.get()) return
        if (waitingForKeyframeAfterDrop) {
            if (!isKeyFrame) return
            waitingForKeyframeAfterDrop = false
        }

        var flags = if (isKeyFrame) PacketFlags.KEYFRAME.toInt() else 0
        if (isHevc) flags = flags or PacketFlags.CODEC_HEVC.toInt()

        val packet = Packet(
            type = PacketType.VIDEO_FRAME,
            flags = flags.toByte(),
            ptsUs = ptsUs,
            payload = frameBytes,
        )

        if (!mediaQueue.offer(packet)) {
            mediaQueue.clear()
            if (isKeyFrame) {
                mediaQueue.offer(packet)
                waitingForKeyframeAfterDrop = false
            } else {
                waitingForKeyframeAfterDrop = true
                listener.onKeyframeRequested()
            }
        }
    }

    override fun sendAudioFrame(opusBytes: ByteArray, ptsUs: Long) {
        if (!running.get()) return
        val packet = Packet(
            type = PacketType.AUDIO_FRAME,
            flags = PacketFlags.NONE,
            ptsUs = ptsUs,
            payload = opusBytes,
        )
        if (!mediaQueue.offer(packet)) {
            mediaQueue.poll()
            mediaQueue.offer(packet)
        }
    }

    private fun dispatchIncomingPacket(packet: Packet) {
        when (packet.type) {
            PacketType.HEARTBEAT -> {
                if ((packet.flags.toInt() and PacketFlags.ACK.toInt()) == 0) {
                    sendPriority(
                        Packet(
                            type = PacketType.HEARTBEAT,
                            flags = PacketFlags.ACK,
                            ptsUs = packet.ptsUs,
                            payload = packet.payload,
                        ),
                    )
                }
            }
            PacketType.REQUEST_KEYFRAME -> listener.onKeyframeRequested()
            PacketType.HELLO, PacketType.STREAM_CONFIG -> {
                listener.onStreamConfigRequested(packet.payload.toString(Charsets.UTF_8))
            }
            PacketType.CONTROL_TOUCH,
            PacketType.CONTROL_KEY,
            PacketType.CONTROL_SCROLL,
            PacketType.CONTROL_TEXT,
            PacketType.CONTROL_SYSTEM,
            PacketType.CLIPBOARD_SYNC,
            -> listener.onControlPacket(packet)
        }
    }

    @Throws(IOException::class)
    private fun writePacketChunked(output: FileOutputStream, packet: Packet) {
        val raw = PacketProtocol.encodePacket(packet)
        var offset = 0
        while (offset < raw.size) {
            val chunk = minOf(USB_BULK_BUFFER_SIZE, raw.size - offset)
            output.write(raw, offset, chunk)
            offset += chunk
        }
        output.flush()
    }

    private fun stopInternal() {
        if (!running.compareAndSet(true, false)) return
        try {
            pfd.close()
        } catch (_: Throwable) {
        }
        writerThread?.interrupt()
        readerThread?.interrupt()
        writerThread = null
        readerThread = null
        listener.onClientDisconnected()
    }

    companion object {
        private const val TAG = "UsbAccessoryTransport"
        const val USB_BULK_BUFFER_SIZE = 16 * 1024
        private const val MAX_MEDIA_QUEUE_DEPTH = 6
    }
}
