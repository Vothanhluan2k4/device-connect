import dgram from 'node:dgram';
import os from 'node:os';
import { DEFAULT_DEVICE_PORT, DiscoveredDevice } from '../../shared/protocol';

export const DISCOVERY_PORT = 27184;
export const PROBE_MAGIC = 'DC_DISCOVER_V1';
export const BEACON_MAGIC = 'DC_BEACON_V1';

export interface BeaconMessage {
  magic: string;
  protocolVersion: number;
  deviceName: string;
  model: string;
  ip: string;
  port: number;
  isUsbTether: boolean;
  interfaceName?: string;
}

interface TrackedNetDevice {
  device: DiscoveredDevice;
  lastSeenMs: number;
}

export function computeSubnetBroadcast(ip: string, netmask: string): string | null {
  const ipParts = ip.split('.').map(Number);
  const maskParts = netmask.split('.').map(Number);
  if (ipParts.length !== 4 || maskParts.length !== 4) return null;
  if ([...ipParts, ...maskParts].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  const bcast = ipParts.map((oct, i) => (oct | (~maskParts[i] & 0xff)) & 0xff);
  return bcast.join('.');
}

export function parseBeaconPacket(
  rawText: string,
  senderIp: string,
): DiscoveredDevice | null {
  try {
    const parsed = JSON.parse(rawText) as Partial<BeaconMessage>;
    if (parsed.magic !== BEACON_MAGIC) return null;
    const host = (parsed.ip && parsed.ip.trim()) || senderIp;
    if (!host) return null;
    const port = Number(parsed.port) || DEFAULT_DEVICE_PORT;
    const isUsb = Boolean(parsed.isUsbTether);

    return {
      id: `${host}:${port}`,
      platform: 'android',
      name: (parsed.deviceName || parsed.model || 'Android Device').trim(),
      model: `${host}:${port}`,
      state: 'ready',
      transport: isUsb ? 'usb-net' : 'lan',
      host,
      port,
    };
  } catch {
    return null;
  }
}

/**
 * Discovers Android devices running Device Connect over USB Tethering (RNDIS/NCM)
 * or local Wi-Fi without requiring USB Debugging or Windows WinUSB driver changes.
 */
export class NetDiscoveryManager {
  private socket: dgram.Socket | null = null;
  private probeTimer: NodeJS.Timeout | null = null;
  private readonly devices = new Map<string, TrackedNetDevice>();
  private onChangeCb: (() => void) | null = null;

  start(onChange?: () => void): void {
    if (this.socket) return;
    this.onChangeCb = onChange ?? null;

    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', () => {
      // Ignore bind conflicts cleanly
    });

    sock.on('message', (msg, rinfo) => {
      const dev = parseBeaconPacket(msg.toString('utf8'), rinfo.address);
      if (!dev) return;
      const existed = this.devices.has(dev.id);
      this.devices.set(dev.id, { device: dev, lastSeenMs: Date.now() });
      if (!existed) {
        this.onChangeCb?.();
      }
    });

    sock.bind(DISCOVERY_PORT, () => {
      try {
        sock.setBroadcast(true);
      } catch {
        // ignore
      }
      this.sendProbe();
    });

    this.socket = sock;
    this.probeTimer = setInterval(() => {
      this.pruneStale();
      this.sendProbe();
    }, 2000);
  }

  sendProbe(): void {
    const sock = this.socket;
    if (!sock) return;
    const payload = Buffer.from(PROBE_MAGIC, 'utf8');
    const targets = new Set<string>(['255.255.255.255']);

    const ifaces = os.networkInterfaces();
    for (const entries of Object.values(ifaces)) {
      for (const entry of entries ?? []) {
        if (entry.family === 'IPv4' && !entry.internal && entry.netmask) {
          const bcast = computeSubnetBroadcast(entry.address, entry.netmask);
          if (bcast) targets.add(bcast);
        }
      }
    }

    for (const target of targets) {
      try {
        sock.send(payload, 0, payload.length, DISCOVERY_PORT, target);
      } catch {
        // ignore unreachable interface
      }
    }
  }

  listDevices(): DiscoveredDevice[] {
    this.pruneStale();
    return Array.from(this.devices.values())
      .map((t) => t.device)
      .sort((a, b) => (a.transport === 'usb-net' ? -1 : b.transport === 'usb-net' ? 1 : 0));
  }

  stop(): void {
    if (this.probeTimer) {
      clearInterval(this.probeTimer);
      this.probeTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
      this.socket = null;
    }
    this.devices.clear();
  }

  private pruneStale(): void {
    const cutoff = Date.now() - 6500;
    let removed = false;
    for (const [id, item] of this.devices.entries()) {
      if (item.lastSeenMs < cutoff) {
        this.devices.delete(id);
        removed = true;
      }
    }
    if (removed) {
      this.onChangeCb?.();
    }
  }
}
