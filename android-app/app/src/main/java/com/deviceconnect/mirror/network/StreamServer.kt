package com.deviceconnect.mirror.network

import android.util.Log
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

interface StreamServerListener {
    fun onClientConnected(remoteAddress: String)
    fun onClientDisconnected()
    fun onStreamConfigRequested(configJson: String)
    fun onKeyframeRequested()
    fun onControlPacket(packet: Packet)
    fun buildHelloPayload(): ByteArray
    fun getCachedVideoConfig(): Pair<ByteArray, Boolean>?
    fun getCachedAudioConfig(): ByteArray?
}

/**
 * TCP server bound to 0.0.0.0:27183 for USB Tethering (RNDIS), LAN, and ADB forwarding.
 * Uses isolated priority, video, and audio queues so audio backpressure can NEVER evict
 * an H.264/H.265 video reference frame and break the client decoder.
 */
class StreamServer(
    private val port: Int = PacketProtocol.DEFAULT_PORT,
    private val listener: StreamServerListener,
) : StreamTransport {
    private val running = AtomicBoolean(false)
    private val activeClient = AtomicReference<Socket?>(null)

    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null

    private val queueLock = ReentrantLock()
    private val hasData = queueLock.newCondition()
    private val priorityQueue = ArrayDeque<Packet>(MAX_PRIORITY_QUEUE_DEPTH)
    private val videoQueue = ArrayDeque<Packet>(MAX_VIDEO_QUEUE_DEPTH)
    private val audioQueue = ArrayDeque<Packet>(MAX_AUDIO_QUEUE_DEPTH)
    private var waitingForKeyframeAfterDrop = false

    override fun start() {
        if (!running.compareAndSet(false, true)) return
        acceptThread = Thread(::acceptLoop, "DeviceConnect-TcpAccept").apply { start() }
    }

    override fun stop() {
        running.set(false)
        signalQueues()
        closeActiveClient()
        try {
            serverSocket?.close()
        } catch (_: Throwable) {
        }
        serverSocket = null
        acceptThread?.interrupt()
        acceptThread = null
    }

    override fun hasClient(): Boolean = activeClient.get()?.isConnected == true

    override fun sendPriority(packet: Packet) {
        if (!hasClient()) return
        queueLock.withLock {
            if (packet.type == PacketType.VIDEO_CONFIG) {
                // Flush stale frames from the previous encoder configuration so they
                // can never be sent after the new SPS/PPS.
                videoQueue.clear()
                waitingForKeyframeAfterDrop = true
            }
            if (priorityQueue.size >= MAX_PRIORITY_QUEUE_DEPTH) {
                priorityQueue.removeFirst()
            }
            priorityQueue.addLast(packet)
            hasData.signal()
        }
    }

    override fun sendVideoFrame(frameBytes: ByteArray, ptsUs: Long, isKeyFrame: Boolean, isHevc: Boolean) {
        if (!hasClient()) return

        var requestKeyframe = false
        queueLock.withLock {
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

            if (videoQueue.size >= MAX_VIDEO_QUEUE_DEPTH) {
                // Video queue congested: drop the entire stale GOP and wait for a clean IDR keyframe
                videoQueue.clear()
                if (isKeyFrame) {
                    videoQueue.addLast(packet)
                    waitingForKeyframeAfterDrop = false
                } else {
                    waitingForKeyframeAfterDrop = true
                    requestKeyframe = true
                }
            } else {
                videoQueue.addLast(packet)
            }
            hasData.signal()
        }

        if (requestKeyframe) {
            listener.onKeyframeRequested()
        }
    }

    override fun sendAudioFrame(opusBytes: ByteArray, ptsUs: Long) {
        if (!hasClient()) return
        val packet = Packet(
            type = PacketType.AUDIO_FRAME,
            flags = PacketFlags.NONE,
            ptsUs = ptsUs,
            payload = opusBytes,
        )
        queueLock.withLock {
            // Drop oldest audio packet only — NEVER evict video frames
            if (audioQueue.size >= MAX_AUDIO_QUEUE_DEPTH) {
                audioQueue.removeFirst()
            }
            audioQueue.addLast(packet)
            hasData.signal()
        }
    }

    private fun signalQueues() {
        queueLock.withLock {
            hasData.signalAll()
        }
    }

    private fun pollNextPacket(sessionOpen: AtomicBoolean): Packet? {
        queueLock.withLock {
            while (
                running.get() &&
                sessionOpen.get() &&
                priorityQueue.isEmpty() &&
                audioQueue.isEmpty() &&
                videoQueue.isEmpty()
            ) {
                try {
                    hasData.await(20, TimeUnit.MILLISECONDS)
                } catch (_: InterruptedException) {
                    return null
                }
            }
            return when {
                priorityQueue.isNotEmpty() -> priorityQueue.removeFirst()
                audioQueue.isNotEmpty() -> audioQueue.removeFirst()
                videoQueue.isNotEmpty() -> videoQueue.removeFirst()
                else -> null
            }
        }
    }

    private fun acceptLoop() {
        try {
            val ss = ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress(InetAddress.getByName("0.0.0.0"), port), 4)
            }
            serverSocket = ss
            Log.i(TAG, "Listening on 0.0.0.0:$port (USB Tethering / LAN / ADB)")

            while (running.get()) {
                val client = try {
                    ss.accept()
                } catch (e: IOException) {
                    if (running.get()) Log.w(TAG, "Accept error", e)
                    break
                }
                handleClientSession(client)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "TCP server failed", t)
        }
    }

    private fun handleClientSession(socket: Socket) {
        closeActiveClient()
        socket.tcpNoDelay = true
        socket.sendBufferSize = 512 * 1024
        activeClient.set(socket)
        queueLock.withLock {
            priorityQueue.clear()
            videoQueue.clear()
            audioQueue.clear()
            waitingForKeyframeAfterDrop = true
        }

        val remote = socket.remoteSocketAddress?.toString() ?: "usb-client"
        Log.i(TAG, "Client connected: $remote")
        listener.onClientConnected(remote)

        val sessionOpen = AtomicBoolean(true)

        val writerThread = Thread({
            try {
                val out = DataOutputStream(BufferedOutputStream(socket.getOutputStream(), 64 * 1024))
                // 1. Send HELLO metadata
                PacketProtocol.writePacket(
                    out,
                    Packet(
                        type = PacketType.HELLO,
                        flags = PacketFlags.NONE,
                        payload = listener.buildHelloPayload(),
                    ),
                )
                // 2. Send cached video SPS/PPS immediately so decoder configures right away
                listener.getCachedVideoConfig()?.let { (cfg, isHevc) ->
                    PacketProtocol.writePacket(
                        out,
                        Packet(
                            type = PacketType.VIDEO_CONFIG,
                            flags = if (isHevc) PacketFlags.CODEC_HEVC else PacketFlags.NONE,
                            payload = cfg,
                        ),
                    )
                }
                // 3. Send cached audio config
                listener.getCachedAudioConfig()?.let { cfg ->
                    PacketProtocol.writePacket(
                        out,
                        Packet(type = PacketType.AUDIO_CONFIG, payload = cfg),
                    )
                }
                // 4. Request immediate IDR keyframe
                listener.onKeyframeRequested()

                while (running.get() && sessionOpen.get() && !socket.isClosed) {
                    val nextPacket = pollNextPacket(sessionOpen) ?: continue
                    PacketProtocol.writePacket(out, nextPacket)
                }
            } catch (e: IOException) {
                if (running.get()) Log.i(TAG, "Writer closed: ${e.message}")
            } finally {
                sessionOpen.set(false)
                try {
                    socket.close()
                } catch (_: Throwable) {
                }
            }
        }, "DeviceConnect-TcpWriter").apply { start() }

        // Reader loop runs on acceptThread until client disconnects
        try {
            val input = DataInputStream(BufferedInputStream(socket.getInputStream(), 32 * 1024))
            while (running.get() && sessionOpen.get() && !socket.isClosed) {
                val packet = PacketProtocol.readPacket(input)
                dispatchIncomingPacket(packet)
            }
        } catch (e: IOException) {
            if (running.get()) Log.i(TAG, "Client disconnected: ${e.message}")
        } finally {
            sessionOpen.set(false)
            signalQueues()
            try {
                socket.close()
            } catch (_: Throwable) {
            }
            writerThread.interrupt()
            try {
                writerThread.join(500)
            } catch (_: InterruptedException) {
            }
            activeClient.compareAndSet(socket, null)
            listener.onClientDisconnected()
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

    private fun closeActiveClient() {
        val prev = activeClient.getAndSet(null)
        try {
            prev?.close()
        } catch (_: Throwable) {
        }
    }

    companion object {
        private const val TAG = "StreamServer"
        private const val MAX_PRIORITY_QUEUE_DEPTH = 64
        private const val MAX_VIDEO_QUEUE_DEPTH = 12
        private const val MAX_AUDIO_QUEUE_DEPTH = 16
    }
}
