import { usb } from 'usb';
import { DiscoveredDevice } from '../../shared/protocol';
import {
  AOA_IDENTIFYING_STRINGS,
  AOA_REQ_GET_PROTOCOL,
  AOA_REQ_SEND_STRING,
  AOA_REQ_START,
  encodeNullTerminatedUtf8,
  formatUsbDeviceId,
  getVendorBrandName,
  isAoaAccessoryDevice,
  isCandidateAndroidUsbDevice,
  parseAoaProtocolVersion,
} from './aoaProtocol';

export interface ByteStreamTransport {
  onData(cb: (chunk: Uint8Array) => void): void;
  onError(cb: (err: Error) => void): void;
  onClose(cb: () => void): void;
  write(bytes: Uint8Array): void;
  close(): void;
}

const USB_BULK_CHUNK_SIZE = 16 * 1024;

export class AoaManager {
  private hotplugListenersRegistered = false;

  async isAvailable(): Promise<boolean> {
    try {
      await usb.getDevices();
      return true;
    } catch {
      return false;
    }
  }

  watchHotplug(onChange: () => void): void {
    if (this.hotplugListenersRegistered) return;
    this.hotplugListenersRegistered = true;
    usb.addEventListener('connect', onChange);
    usb.addEventListener('disconnect', onChange);
  }

  async listDevices(): Promise<DiscoveredDevice[]> {
    let rawDevices: USBDevice[];
    try {
      rawDevices = await usb.getDevices();
    } catch {
      return [];
    }

    const result: DiscoveredDevice[] = [];
    for (const dev of rawDevices) {
      if (!isCandidateAndroidUsbDevice(dev.vendorId, dev.productId)) continue;
      const aoaActive = isAoaAccessoryDevice(dev.vendorId, dev.productId);
      const brand = getVendorBrandName(dev.vendorId);
      const product = dev.productName?.trim() || (aoaActive ? 'Android USB Accessory' : `${brand} Phone`);
      const id = formatUsbDeviceId(dev.vendorId, dev.productId, dev.serialNumber);

      result.push({
        id,
        platform: 'android',
        name: aoaActive ? `${product} (USB Ready)` : product,
        model: `${brand} • ${dev.vendorId.toString(16)}:${dev.productId.toString(16)}`,
        state: 'ready',
        transport: 'aoa-usb',
        aoaActive,
      });
    }
    return result;
  }

  /**
   * Switches a regular USB-plugged Android phone (USB Debugging OFF) into Android Open Accessory
   * mode so the phone pops up "Open Device Connect?", then opens the Bulk IN/OUT data stream.
   */
  async openAoaStream(deviceId: string): Promise<ByteStreamTransport> {
    const devices = await usb.getDevices();
    let target = devices.find(
      (d) => formatUsbDeviceId(d.vendorId, d.productId, d.serialNumber) === deviceId,
    );

    // Fallback: if device already switched to AOA PID on its own, pick active AOA device
    if (!target) {
      target = devices.find((d) => isAoaAccessoryDevice(d.vendorId, d.productId));
    }

    if (!target) {
      throw new Error('USB Android device not found. Replug the USB cable and try again.');
    }

    let aoaDevice: USBDevice;
    if (isAoaAccessoryDevice(target.vendorId, target.productId)) {
      aoaDevice = target;
    } else {
      await this.switchDeviceToAoaMode(target);
      aoaDevice = await this.waitForAoaReenumeration(6500);
    }

    return this.claimAndCreateBulkStream(aoaDevice);
  }

  private async switchDeviceToAoaMode(device: USBDevice): Promise<void> {
    try {
      await device.open();
      if (!device.configuration && device.configurations.length > 0) {
        await device.selectConfiguration(device.configurations[0].configurationValue);
      }
      const firstIface = device.configuration?.interfaces[0];
      if (firstIface) {
        await device.claimInterface(firstIface.interfaceNumber);
      }
    } catch (err) {
      const msg = (err as Error).message || '';
      try {
        await device.close();
      } catch {
        // ignore
      }
      if (/incompatible driver|access denied|not supported|invalid state/i.test(msg)) {
        throw new Error(
          `Windows đang gán driver MTP/PTP (WPD) cho ${device.productName || 'điện thoại'} nên chặn kết nối USB AOA trực tiếp. ` +
            `Cách nhanh nhất (không cần USB Debugging, không cần cài driver): bật "Chia sẻ kết nối qua USB (USB Tethering)" trên điện thoại hoặc dùng chung Wi-Fi, mở app Device Connect → bấm "Start Mirror", rồi chọn thiết bị ở mục USB Network / LAN. ` +
            `(Hoặc cài driver WinUSB qua Zadig nếu muốn dùng AOA thuần.)`,
        );
      }
      throw new Error(`Cannot open Android USB interface: ${msg}`);
    }

    try {
      const protoRes = await device.controlTransferIn(
        {
          requestType: 'vendor',
          recipient: 'device',
          request: AOA_REQ_GET_PROTOCOL,
          value: 0,
          index: 0,
        },
        2,
      );

      const version = parseAoaProtocolVersion(protoRes.data ?? null);
      if (version < 1) {
        throw new Error(
          `This USB device does not support Android Open Accessory (AOA protocol version=${version}).`,
        );
      }

      for (let i = 0; i < AOA_IDENTIFYING_STRINGS.length; i++) {
        const bytes = encodeNullTerminatedUtf8(AOA_IDENTIFYING_STRINGS[i]);
        await device.controlTransferOut(
          {
            requestType: 'vendor',
            recipient: 'device',
            request: AOA_REQ_SEND_STRING,
            value: 0,
            index: i,
          },
          bytes,
        );
      }

      await device.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: AOA_REQ_START,
        value: 0,
        index: 0,
      });
    } finally {
      try {
        await device.close();
      } catch {
        // Expected when device disconnects to re-enumerate in AOA mode
      }
    }
  }

  private async waitForAoaReenumeration(timeoutMs: number): Promise<USBDevice> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const list = await usb.getDevices();
      const found = list.find((d) => isAoaAccessoryDevice(d.vendorId, d.productId));
      if (found) {
        // Small settle delay for OS driver attachment
        await new Promise((r) => setTimeout(r, 350));
        return found;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(
      'Timed out waiting for phone to enter USB Accessory mode. Tap "Allow" / "Open Device Connect" on your phone screen and click Mirror again.',
    );
  }

  private async claimAndCreateBulkStream(device: USBDevice): Promise<ByteStreamTransport> {
    await device.open();
    if (!device.configuration) {
      await device.selectConfiguration(1);
    }

    const interfaces = device.configuration?.interfaces ?? [];
    let chosenIface = interfaces.find((iface) =>
      iface.alternates.some(
        (alt) =>
          alt.interfaceClass === 0xff &&
          alt.endpoints.some((e) => e.type === 'bulk' && e.direction === 'in') &&
          alt.endpoints.some((e) => e.type === 'bulk' && e.direction === 'out'),
      ),
    );
    if (!chosenIface) {
      chosenIface = interfaces.find((iface) =>
        iface.alternates.some(
          (alt) =>
            alt.endpoints.some((e) => e.type === 'bulk' && e.direction === 'in') &&
            alt.endpoints.some((e) => e.type === 'bulk' && e.direction === 'out'),
        ),
      );
    }

    if (!chosenIface) {
      await device.close().catch(() => {});
      throw new Error('AOA USB device has no bulk IN/OUT endpoints.');
    }

    await device.claimInterface(chosenIface.interfaceNumber);
    const alt = chosenIface.alternate;
    const inEp = alt.endpoints.find((e) => e.type === 'bulk' && e.direction === 'in');
    const outEp = alt.endpoints.find((e) => e.type === 'bulk' && e.direction === 'out');

    if (!inEp || !outEp) {
      await device.close().catch(() => {});
      throw new Error('Missing bulk IN or OUT endpoint on AOA interface.');
    }

    let closed = false;
    let dataCb: ((chunk: Uint8Array) => void) | null = null;
    let errorCb: ((err: Error) => void) | null = null;
    let closeCb: (() => void) | null = null;
    let writeQueue: Promise<void> = Promise.resolve();

    const finishClose = () => {
      if (closed) return;
      closed = true;
      device.releaseInterface(chosenIface!.interfaceNumber).catch(() => {});
      device.close().catch(() => {});
      closeCb?.();
    };

    // Continuous Bulk IN read loop
    const startReadLoop = async () => {
      while (!closed) {
        try {
          const res = await device.transferIn(inEp.endpointNumber, USB_BULK_CHUNK_SIZE);
          if (closed) break;
          if (res.status === 'ok' && res.data && res.data.byteLength > 0) {
            const bytes = new Uint8Array(
              res.data.buffer,
              res.data.byteOffset,
              res.data.byteLength,
            );
            dataCb?.(bytes);
          } else if (res.status === 'stall') {
            await device.clearHalt('in', inEp.endpointNumber);
          }
        } catch (err) {
          if (!closed) {
            errorCb?.(err as Error);
            finishClose();
          }
          break;
        }
      }
    };

    // Start loop on next tick so caller can attach onData/onError listeners first
    queueMicrotask(() => {
      startReadLoop().catch(() => {});
    });

    return {
      onData(cb) {
        dataCb = cb;
      },
      onError(cb) {
        errorCb = cb;
      },
      onClose(cb) {
        closeCb = cb;
      },
      write(bytes: Uint8Array) {
        if (closed) return;
        const copy = bytes.slice();
        writeQueue = writeQueue
          .then(async () => {
            let offset = 0;
            while (!closed && offset < copy.byteLength) {
              const slice = copy.subarray(
                offset,
                Math.min(copy.byteLength, offset + USB_BULK_CHUNK_SIZE),
              );
              await device.transferOut(outEp.endpointNumber, slice);
              offset += slice.byteLength;
            }
          })
          .catch(() => {
            // Transient write errors will surface via read loop disconnect
          });
      },
      close() {
        finishClose();
      },
    };
  }
}
