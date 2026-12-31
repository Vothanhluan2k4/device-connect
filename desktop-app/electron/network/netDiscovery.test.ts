import { describe, expect, it } from 'vitest';
import { BEACON_MAGIC, computeSubnetBroadcast, parseBeaconPacket } from './netDiscovery';

describe('NetDiscoveryManager helpers', () => {
  it('computes IPv4 subnet broadcast address accurately', () => {
    expect(computeSubnetBroadcast('192.168.42.10', '255.255.255.0')).toBe('192.168.42.255');
    expect(computeSubnetBroadcast('10.0.12.5', '255.255.0.0')).toBe('10.0.255.255');
    expect(computeSubnetBroadcast('bad-ip', '255.255.255.0')).toBeNull();
  });

  it('parses USB Tethering and Wi-Fi Android discovery beacons', () => {
    const usbJson = JSON.stringify({
      magic: BEACON_MAGIC,
      protocolVersion: 1,
      deviceName: 'Xiaomi Redmi Note 12 Turbo',
      model: '23049RAD8C',
      ip: '192.168.42.129',
      port: 27183,
      isUsbTether: true,
    });
    const usbDev = parseBeaconPacket(usbJson, '192.168.42.129');
    expect(usbDev).toMatchObject({
      id: '192.168.42.129:27183',
      name: 'Xiaomi Redmi Note 12 Turbo',
      transport: 'usb-net',
      host: '192.168.42.129',
      port: 27183,
    });

    const lanJson = JSON.stringify({
      magic: BEACON_MAGIC,
      protocolVersion: 1,
      deviceName: 'Pixel 8',
      ip: '',
      port: 27183,
      isUsbTether: false,
    });
    const lanDev = parseBeaconPacket(lanJson, '192.168.1.45');
    expect(lanDev).toMatchObject({
      id: '192.168.1.45:27183',
      transport: 'lan',
      host: '192.168.1.45',
    });
  });
});
