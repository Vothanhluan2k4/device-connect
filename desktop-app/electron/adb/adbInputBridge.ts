import { AdbManager } from './adbManager';
import {
  SystemAction,
  TouchAction,
  decodeKeyPayload,
  decodeScrollPayload,
  decodeTouchPayload,
} from '../../shared/protocol';

interface PointerState {
  downX: number;
  downY: number;
  lastX: number;
  lastY: number;
  downAtMs: number;
  moved: boolean;
}

/**
 * Low-latency USB ADB Input Bridge (Hybrid mode).
 * Allows controlling Android without requiring AccessibilityService or Android 13+
 * sideloaded "Restricted Settings" approval.
 */
export class AdbInputBridge {
  private pointer: PointerState | null = null;
  private screenWidth = 1080;
  private screenHeight = 2400;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly adb: AdbManager,
    private readonly serial: string,
  ) {}

  updateScreenSize(width: number, height: number): void {
    if (width > 0 && height > 0) {
      this.screenWidth = width;
      this.screenHeight = height;
    }
  }

  handleTouch(payload: Uint8Array): void {
    const evt = decodeTouchPayload(payload);
    const x = Math.round(evt.xNorm * this.screenWidth);
    const y = Math.round(evt.yNorm * this.screenHeight);

    if (evt.action === TouchAction.DOWN) {
      this.pointer = {
        downX: x,
        downY: y,
        lastX: x,
        lastY: y,
        downAtMs: Date.now(),
        moved: false,
      };
      return;
    }

    if (evt.action === TouchAction.MOVE && this.pointer) {
      const dx = x - this.pointer.downX;
      const dy = y - this.pointer.downY;
      if (Math.hypot(dx, dy) > 12) {
        this.pointer.moved = true;
      }
      this.pointer.lastX = x;
      this.pointer.lastY = y;
      return;
    }

    if ((evt.action === TouchAction.UP || evt.action === TouchAction.CANCEL) && this.pointer) {
      const p = this.pointer;
      this.pointer = null;
      const durationMs = Math.min(2000, Math.max(40, Date.now() - p.downAtMs));

      if (!p.moved && durationMs < 350) {
        this.enqueueShell(['input', 'tap', String(x), String(y)]);
      } else {
        this.enqueueShell([
          'input',
          'swipe',
          String(p.downX),
          String(p.downY),
          String(x),
          String(y),
          String(durationMs),
        ]);
      }
    }
  }

  handleScroll(payload: Uint8Array): void {
    const evt = decodeScrollPayload(payload);
    const cx = Math.round(evt.xNorm * this.screenWidth);
    const cy = Math.round(evt.yNorm * this.screenHeight);
    const dx = Math.round(-evt.deltaX * this.screenWidth * 0.25);
    const dy = Math.round(-evt.deltaY * this.screenHeight * 0.25);
    const ex = Math.max(10, Math.min(this.screenWidth - 10, cx + dx));
    const ey = Math.max(10, Math.min(this.screenHeight - 10, cy + dy));
    this.enqueueShell(['input', 'swipe', String(cx), String(cy), String(ex), String(ey), '120']);
  }

  handleKey(payload: Uint8Array): void {
    const evt = decodeKeyPayload(payload);
    if (evt.action !== 0) return; // Fire on key-down
    this.enqueueShell(['input', 'keyevent', String(evt.keyCode)]);
  }

  handleSystemAction(actionByte: number): void {
    switch (actionByte) {
      case SystemAction.BACK:
        this.enqueueShell(['input', 'keyevent', '4']);
        break;
      case SystemAction.HOME:
        this.enqueueShell(['input', 'keyevent', '3']);
        break;
      case SystemAction.RECENTS:
        this.enqueueShell(['input', 'keyevent', '187']);
        break;
      case SystemAction.NOTIFICATIONS:
        this.enqueueShell(['cmd', 'statusbar', 'expand-notifications']);
        break;
      case SystemAction.QUICK_SETTINGS:
        this.enqueueShell(['cmd', 'statusbar', 'expand-settings']);
        break;
      case SystemAction.POWER:
        this.enqueueShell(['input', 'keyevent', '26']);
        break;
      case SystemAction.VOLUME_UP:
        this.enqueueShell(['input', 'keyevent', '24']);
        break;
      case SystemAction.VOLUME_DOWN:
        this.enqueueShell(['input', 'keyevent', '25']);
        break;
      case SystemAction.ROTATE:
        this.enqueueShell(['settings', 'put', 'system', 'accelerometer_rotation', '0']);
        break;
    }
  }

  handleText(text: string): void {
    if (!text) return;
    // Escape ASCII shell characters for `input text`; Unicode falls back to clipboard packet
    const isSafeAscii = /^[\x20-\x7E]+$/.test(text);
    if (!isSafeAscii) return;
    const escaped = text
      .replace(/\\/g, '\\\\')
      .replace(/ /g, '%s')
      .replace(/(["'&|;<>()$`*?[\]#~=%])/g, '\\$1');
    this.enqueueShell(['input', 'text', escaped]);
  }

  private enqueueShell(cmdArgs: string[]): void {
    this.queue = this.queue
      .then(() => this.adb.runAdb(['-s', this.serial, 'shell', ...cmdArgs], 4000))
      .then(() => undefined)
      .catch(() => undefined);
  }
}
