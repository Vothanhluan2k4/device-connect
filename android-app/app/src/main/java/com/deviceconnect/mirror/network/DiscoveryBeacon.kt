package com.deviceconnect.mirror.network

import android.os.Build
import android.util.Log
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException
import java.util.concurrent.atomic.AtomicBoolean

data class LocalNetEndpoint(
    val ip: String,
    val interfaceName: String,
    val isUsbTether: Boolean,
    val broadcastIp: String?,
)

/**
 * Broadcasts device presence on UDP port 27184 over USB Tethering (RNDIS/NCM)
 * and local Wi-Fi interfaces so the Desktop app discovers the phone automatically
 * with ZERO USB Debugging and ZERO Windows WinUSB driver installation.
 */
class DiscoveryBeacon(
    private val tcpPort: Int = PacketProtocol.DEFAULT_PORT,
) {
    private val running = AtomicBoolean(false)
    private var socket: DatagramSocket? = null
    private var workerThread: Thread? = null

    fun start() {
        if (!running.compareAndSet(false, true)) return
        workerThread = Thread(::runLoop, "DeviceConnect-UdpBeacon").apply { start() }
    }

    fun stop() {
        running.set(false)
        try {
            socket?.close()
        } catch (_: Throwable) {
        }
        socket = null
        workerThread?.interrupt()
        workerThread = null
    }

    private fun runLoop() {
        try {
            val sock = DatagramSocket(DISCOVERY_PORT).apply {
                reuseAddress = true
                broadcast = true
                soTimeout = 1000
            }
            socket = sock

            val rxBuf = ByteArray(512)
            var lastBroadcastMs = 0L

            while (running.get()) {
                val now = System.currentTimeMillis()
                if (now - lastBroadcastMs >= 1200L) {
                    broadcastPresence(sock)
                    lastBroadcastMs = now
                }

                try {
                    val req = DatagramPacket(rxBuf, rxBuf.size)
                    sock.receive(req)
                    val msg = String(req.data, 0, req.length, Charsets.UTF_8).trim()
                    if (msg == PROBE_MAGIC) {
                        val endpoint = findActiveEndpoints().firstOrNull()
                        val replyBytes = buildBeaconJson(endpoint).toByteArray(Charsets.UTF_8)
                        val resp = DatagramPacket(
                            replyBytes,
                            replyBytes.size,
                            req.address,
                            req.port,
                        )
                        sock.send(resp)
                    }
                } catch (_: SocketTimeoutException) {
                    // Normal periodic tick
                }
            }
        } catch (t: Throwable) {
            if (running.get()) Log.w(TAG, "UDP discovery beacon stopped: ${t.message}")
        } finally {
            try {
                socket?.close()
            } catch (_: Throwable) {
            }
            socket = null
        }
    }

    private fun broadcastPresence(sock: DatagramSocket) {
        val endpoints = findActiveEndpoints()
        for (ep in endpoints) {
            val payload = buildBeaconJson(ep).toByteArray(Charsets.UTF_8)
            val targets = buildList {
                if (ep.broadcastIp != null) add(ep.broadcastIp)
                add("255.255.255.255")
            }.distinct()

            for (target in targets) {
                try {
                    val addr = InetAddress.getByName(target)
                    sock.send(DatagramPacket(payload, payload.size, addr, DISCOVERY_PORT))
                } catch (_: Throwable) {
                }
            }
        }
    }

    private fun buildBeaconJson(ep: LocalNetEndpoint?): String {
        return JSONObject().apply {
            put("magic", BEACON_MAGIC)
            put("protocolVersion", 1)
            put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            put("model", Build.MODEL)
            put("ip", ep?.ip ?: "")
            put("port", tcpPort)
            put("isUsbTether", ep?.isUsbTether ?: false)
            put("interfaceName", ep?.interfaceName ?: "")
        }.toString()
    }

    companion object {
        private const val TAG = "DiscoveryBeacon"
        const val DISCOVERY_PORT = 27184
        const val PROBE_MAGIC = "DC_DISCOVER_V1"
        const val BEACON_MAGIC = "DC_BEACON_V1"

        fun findActiveEndpoints(): List<LocalNetEndpoint> {
            val results = mutableListOf<LocalNetEndpoint>()
            try {
                val ifaces = NetworkInterface.getNetworkInterfaces() ?: return emptyList()
                while (ifaces.hasMoreElements()) {
                    val nif = ifaces.nextElement()
                    if (!nif.isUp || nif.isLoopback) continue
                    val name = nif.name.lowercase()
                    val isUsb = name.startsWith("rndis") || name.startsWith("ncm") || name.startsWith("usb")
                    val isWifi = name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("swlan")
                    if (!isUsb && !isWifi) continue

                    for (ia in nif.interfaceAddresses) {
                        val addr = ia.address
                        if (addr is Inet4Address && !addr.isLoopbackAddress) {
                            results += LocalNetEndpoint(
                                ip = addr.hostAddress ?: continue,
                                interfaceName = nif.name,
                                isUsbTether = isUsb,
                                broadcastIp = ia.broadcast?.hostAddress,
                            )
                        }
                    }
                }
            } catch (_: Throwable) {
            }
            // Prioritize USB Tethering interfaces before Wi-Fi
            return results.sortedByDescending { it.isUsbTether }
        }

        fun formatDisplayAddress(port: Int = PacketProtocol.DEFAULT_PORT): String {
            val ep = findActiveEndpoints().firstOrNull() ?: return "USB / Port $port"
            val tag = if (ep.isUsbTether) "USB Tether" else "Wi-Fi"
            return "${ep.ip}:$port ($tag)"
        }
    }
}
