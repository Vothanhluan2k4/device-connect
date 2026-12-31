import { describe, expect, it } from 'vitest';
import { parseAdbDevicesOutput } from './adbManager';

describe('parseAdbDevicesOutput', () => {
  it('parses ready, unauthorized, and offline USB Android devices', () => {
    const sample = `
* daemon started successfully
List of devices attached
R5CT30ABCDE            device product:b0qxxx model:SM_S908B device:b0q transport_id:1
3A141FDH200042         unauthorized usb:1-2 transport_id:2
emulator-5554          offline product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64
`;
    const devices = parseAdbDevicesOutput(sample);
    expect(devices).toHaveLength(3);
    expect(devices[0]).toMatchObject({
      id: 'R5CT30ABCDE',
      platform: 'android',
      name: 'SM S908B',
      state: 'ready',
    });
    expect(devices[1]).toMatchObject({
      id: '3A141FDH200042',
      state: 'unauthorized',
    });
    expect(devices[2]).toMatchObject({
      id: 'emulator-5554',
      state: 'offline',
    });
  });
});
