import net from 'node:net';
import { DiscoveredDevice } from '../../shared/protocol';

const USBMUX_VERSION_PLIST = 1;
const USBMUX_MSG_PLIST = 8;
const USBMUX_HEADER_SIZE = 16;

export interface UsbmuxDeviceRecord {
  deviceId: number;
  serialNumber: string;
  productId: number;
  connectionType: string;
}

export function buildUsbmuxPlistPacket(xmlBody: string, tag: number): Buffer {
  const bodyBuf = Buffer.from(xmlBody, 'utf8');
  const totalLen = USBMUX_HEADER_SIZE + bodyBuf.byteLength;
  const header = Buffer.alloc(USBMUX_HEADER_SIZE);
  header.writeUInt32LE(totalLen, 0);
  header.writeUInt32LE(USBMUX_VERSION_PLIST, 4);
  header.writeUInt32LE(USBMUX_MSG_PLIST, 8);
  header.writeUInt32LE(tag >>> 0, 12);
  return Buffer.concat([header, bodyBuf]);
}

export function parseUsbmuxDeviceListXml(xml: string): UsbmuxDeviceRecord[] {
  const results: UsbmuxDeviceRecord[] = [];
  const dictMatches = xml.match(/<dict>[\s\S]*?<\/dict>/g) ?? [];
  for (const block of dictMatches) {
    const serial = extractPlistString(block, 'SerialNumber');
    const connType = extractPlistString(block, 'ConnectionType');
    const deviceId = extractPlistInteger(block, 'DeviceID');
    const productId = extractPlistInteger(block, 'ProductID');

    if (serial && deviceId !== null && (!connType || connType.toUpperCase() === 'USB')) {
      results.push({
        deviceId,
        serialNumber: serial,
        productId: productId ?? 0,
        connectionType: connType ?? 'USB',
      });
    }
  }
  return results;
}

function extractPlistString(xml: string, key: string): string | null {
  const re = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`);
  const m = xml.match(re);
  return m ? m[1].trim() : null;
}

function extractPlistInteger(xml: string, key: string): number | null {
  const re = new RegExp(`<key>${key}</key>\\s*<integer>(\\d+)</integer>`);
  const m = xml.match(re);
  return m ? Number(m[1]) : null;
}

const LIST_DEVICES_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>MessageType</key>
  <string>ListDevices</string>
  <key>ClientVersionString</key>
  <string>device-connect-1.0</string>
  <key>ProgName</key>
  <string>DeviceConnect</string>
</dict>
</plist>`;

/**
 * Phase 5 foundation: native usbmuxd client for discovering USB-connected iPhones/iPads
 * on Windows (127.0.0.1:27015 via Apple Mobile Device Service) and macOS/Linux (/var/run/usbmuxd).
 */
export class UsbmuxClient {
  private tagSeq = 1;

  private connectSocket(): net.Socket {
    if (process.platform === 'win32') {
      return net.connect({ host: '127.0.0.1', port: 27015 });
    }
    return net.connect('/var/run/usbmuxd');
  }

  async isAvailable(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const sock = this.connectSocket();
      const timer = setTimeout(() => {
        sock.destroy();
        resolve(false);
      }, 600);
      sock.once('connect', () => {
        clearTimeout(timer);
        sock.destroy();
        resolve(true);
      });
      sock.once('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
  }

  async listDevices(): Promise<DiscoveredDevice[]> {
    return new Promise<DiscoveredDevice[]>((resolve) => {
      const sock = this.connectSocket();
      const chunks: Buffer[] = [];
      let expectedLength: number | null = null;

      const finish = (devices: DiscoveredDevice[]) => {
        clearTimeout(timer);
        sock.destroy();
        resolve(devices);
      };

      const timer = setTimeout(() => finish([]), 1200);

      sock.once('error', () => finish([]));

      sock.once('connect', () => {
        sock.write(buildUsbmuxPlistPacket(LIST_DEVICES_PLIST, this.tagSeq++));
      });

      sock.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
        const merged = Buffer.concat(chunks);
        if (expectedLength === null && merged.byteLength >= USBMUX_HEADER_SIZE) {
          expectedLength = merged.readUInt32LE(0);
        }
        if (expectedLength !== null && merged.byteLength >= expectedLength) {
          const xml = merged.subarray(USBMUX_HEADER_SIZE, expectedLength).toString('utf8');
          const records = parseUsbmuxDeviceListXml(xml);
          const mapped: DiscoveredDevice[] = records.map((r) => ({
            id: r.serialNumber,
            platform: 'ios',
            name: `iPhone / iPad (${r.serialNumber.slice(0, 8)})`,
            model: `Apple USB 0x${r.productId.toString(16)}`,
            state: 'ready',
            transport: 'usbmux-usb',
          }));
          finish(mapped);
        }
      });
    });
  }
}

export interface IosHidStatus {
  platformSupported: boolean;
  requiresAssistiveTouch: boolean;
  instructions: string[];
}

export function getIosControlGuidance(): IosHidStatus {
  return {
    platformSupported: process.platform === 'darwin' || process.platform === 'linux' || process.platform === 'win32',
    requiresAssistiveTouch: true,
    instructions: [
      'Apple forbids third-party iOS apps from injecting touch/keyboard events into other apps without jailbreak.',
      'To control iPhone from your laptop: pair via Bluetooth HID (Peripheral Role) and enable Settings -> Accessibility -> Touch -> AssistiveTouch on iPhone.',
      'For USB video & audio on Windows, ensure Apple Devices / iTunes (Apple Mobile Device Service) is installed so usbmuxd runs on 127.0.0.1:27015.',
    ],
  };
}
