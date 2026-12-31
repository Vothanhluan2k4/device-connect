/**
 * Android Open Accessory (AOA v1/v2) USB protocol constants and helpers.
 * Enables direct high-speed USB communication over a normal charging/data cable
 * WITHOUT enabling Developer Options or USB Debugging on Android.
 */

export const AOA_VID_GOOGLE = 0x18d1;

export const AOA_ACCESSORY_PIDS = new Set<number>([
  0x2d00, // Accessory
  0x2d01, // Accessory + ADB
  0x2d04, // Accessory + Audio
  0x2d05, // Accessory + Audio + ADB
]);

export const AOA_REQ_GET_PROTOCOL = 51;
export const AOA_REQ_SEND_STRING = 52;
export const AOA_REQ_START = 53;

export const AOA_IDENTIFYING_STRINGS: readonly string[] = [
  'DeviceConnect', // 0: Manufacturer (must match android res/xml/accessory_filter.xml)
  'UsbMirror', // 1: Model
  'Device Connect USB Screen Mirror', // 2: Description
  '1.0', // 3: Version
  'https://github.com/Vothanhluan2k4/device-connect', // 4: URI
  'DC-USB-0001', // 5: Serial
];

export const KNOWN_ANDROID_VENDORS: ReadonlyMap<number, string> = new Map([
  [0x04e8, 'Samsung'],
  [0x18d1, 'Google'],
  [0x2717, 'Xiaomi'],
  [0x2a70, 'OnePlus'],
  [0x22d9, 'OPPO / Realme'],
  [0x2d95, 'vivo'],
  [0x12d1, 'Huawei'],
  [0x22b8, 'Motorola'],
  [0x0fce, 'Sony'],
  [0x1004, 'LG'],
  [0x0b05, 'ASUS'],
  [0x0bb4, 'HTC'],
  [0x19d2, 'ZTE'],
  [0x17ef, 'Lenovo'],
  [0x05c6, 'Qualcomm Android'],
  [0x0e8d, 'MediaTek Android'],
  [0x2b4c, 'Nokia'],
  [0x2e04, 'Nothing'],
  [0x2916, 'Honor'],
]);

export function isAoaAccessoryDevice(vendorId: number, productId: number): boolean {
  return vendorId === AOA_VID_GOOGLE && AOA_ACCESSORY_PIDS.has(productId);
}

export function isCandidateAndroidUsbDevice(vendorId: number, productId: number): boolean {
  if (isAoaAccessoryDevice(vendorId, productId)) return true;
  if (vendorId === 0x05ac) return false; // Apple (handled via usbmuxd)
  return KNOWN_ANDROID_VENDORS.has(vendorId);
}

export function getVendorBrandName(vendorId: number): string {
  return KNOWN_ANDROID_VENDORS.get(vendorId) ?? `USB 0x${vendorId.toString(16)}`;
}

export function encodeNullTerminatedUtf8(text: string): Uint8Array {
  const encoded = new TextEncoder().encode(text);
  const out = new Uint8Array(encoded.byteLength + 1);
  out.set(encoded, 0);
  out[encoded.byteLength] = 0;
  return out;
}

export function parseAoaProtocolVersion(data: Uint8Array | DataView | null | undefined): number {
  if (!data || data.byteLength < 2) return 0;
  if (data instanceof DataView) {
    return data.getUint16(0, true);
  }
  return data[0] | (data[1] << 8);
}

export function formatUsbDeviceId(vendorId: number, productId: number, serial?: string | null): string {
  const vid = vendorId.toString(16).padStart(4, '0');
  const pid = productId.toString(16).padStart(4, '0');
  return serial ? `usb:${vid}:${pid}:${serial}` : `usb:${vid}:${pid}`;
}
