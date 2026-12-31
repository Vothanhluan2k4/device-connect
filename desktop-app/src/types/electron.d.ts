import type { DeviceConnectBridge } from '../../electron/preload';

declare global {
  interface Window {
    deviceConnect: DeviceConnectBridge;
  }
}

export {};
