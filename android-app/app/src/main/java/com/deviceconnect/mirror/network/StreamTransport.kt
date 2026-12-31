package com.deviceconnect.mirror.network

interface StreamTransport {
    fun start()
    fun stop()
    fun hasClient(): Boolean
    fun sendPriority(packet: Packet)
    fun sendVideoFrame(frameBytes: ByteArray, ptsUs: Long, isKeyFrame: Boolean, isHevc: Boolean)
    fun sendAudioFrame(opusBytes: ByteArray, ptsUs: Long)
}
