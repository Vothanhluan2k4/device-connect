import { describe, expect, it } from 'vitest';
import { buildUsbmuxPlistPacket, parseUsbmuxDeviceListXml } from './usbmuxClient';

describe('usbmuxd framing and plist parser', () => {
  it('encodes 16-byte little-endian usbmuxd plist header', () => {
    const xml = '<plist><dict/></plist>';
    const pkt = buildUsbmuxPlistPacket(xml, 7);
    expect(pkt.readUInt32LE(0)).toBe(16 + Buffer.byteLength(xml));
    expect(pkt.readUInt32LE(4)).toBe(1);
    expect(pkt.readUInt32LE(8)).toBe(8);
    expect(pkt.readUInt32LE(12)).toBe(7);
  });

  it('extracts USB iOS devices from usbmuxd ListDevices XML', () => {
    const xml = `
      <plist version="1.0"><dict>
        <key>DeviceList</key>
        <array>
          <dict>
            <key>DeviceID</key><integer>42</integer>
            <key>Properties</key>
            <dict>
              <key>ConnectionType</key><string>USB</string>
              <key>DeviceID</key><integer>42</integer>
              <key>ProductID</key><integer>4776</integer>
              <key>SerialNumber</key><string>00008130-001A2B3C4D5E</string>
            </dict>
          </dict>
        </array>
      </dict></plist>
    `;
    const parsed = parseUsbmuxDeviceListXml(xml);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toEqual({
      deviceId: 42,
      serialNumber: '00008130-001A2B3C4D5E',
      productId: 4776,
      connectionType: 'USB',
    });
  });
});
