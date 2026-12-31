import { describe, expect, it } from 'vitest';
import {
  AOA_IDENTIFYING_STRINGS,
  AOA_VID_GOOGLE,
  encodeNullTerminatedUtf8,
  formatUsbDeviceId,
  isAoaAccessoryDevice,
  isCandidateAndroidUsbDevice,
  parseAoaProtocolVersion,
} from './aoaProtocol';

describe('Android Open Accessory (AOA) protocol helpers', () => {
  it('recognizes AOA accessory PIDs and Android vendor IDs while excluding Apple', () => {
    expect(isAoaAccessoryDevice(AOA_VID_GOOGLE, 0x2d00)).toBe(true);
    expect(isAoaAccessoryDevice(AOA_VID_GOOGLE, 0x2d01)).toBe(true);
    expect(isAoaAccessoryDevice(0x04e8, 0x6860)).toBe(false);

    expect(isCandidateAndroidUsbDevice(0x04e8, 0x6860)).toBe(true); // Samsung MTP
    expect(isCandidateAndroidUsbDevice(0x2717, 0xff40)).toBe(true); // Xiaomi MTP
    expect(isCandidateAndroidUsbDevice(0x05ac, 0x12a8)).toBe(false); // Apple iPhone
  });

  it('encodes null-terminated UTF-8 AOA strings matching Android accessory_filter.xml', () => {
    expect(AOA_IDENTIFYING_STRINGS[0]).toBe('DeviceConnect');
    expect(AOA_IDENTIFYING_STRINGS[1]).toBe('UsbMirror');
    expect(AOA_IDENTIFYING_STRINGS[3]).toBe('1.0');

    const encoded = encodeNullTerminatedUtf8('DeviceConnect');
    expect(encoded[encoded.byteLength - 1]).toBe(0);
    expect(new TextDecoder().decode(encoded.subarray(0, encoded.byteLength - 1))).toBe(
      'DeviceConnect',
    );
  });

  it('parses little-endian uint16 AOA protocol version and formats USB IDs', () => {
    expect(parseAoaProtocolVersion(new Uint8Array([0x02, 0x00]))).toBe(2);
    expect(parseAoaProtocolVersion(new Uint8Array([0x01, 0x00]))).toBe(1);
    expect(parseAoaProtocolVersion(null)).toBe(0);
    expect(formatUsbDeviceId(0x18d1, 0x2d00, 'ABC123')).toBe('usb:18d1:2d00:ABC123');
  });
});
