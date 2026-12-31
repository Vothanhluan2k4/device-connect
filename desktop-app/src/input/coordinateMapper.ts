export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface NormalizedPoint {
  xNorm: number;
  yNorm: number;
  inside: boolean;
}

/**
 * Computes the largest display size inside a container that preserves the exact
 * video aspect ratio without overflowing horizontally or vertically.
 */
export function computeFittedViewportSize(
  containerWidth: number,
  containerHeight: number,
  videoWidth: number,
  videoHeight: number,
): { width: number; height: number } {
  if (containerWidth <= 0 || containerHeight <= 0 || videoWidth <= 0 || videoHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(containerWidth / videoWidth, containerHeight / videoHeight);
  return {
    width: Math.max(1, Math.floor(videoWidth * scale)),
    height: Math.max(1, Math.floor(videoHeight * scale)),
  };
}

/**
 * Maps a pointer coordinate inside an element rendering a letterboxed/pillarboxed
 * (`object-fit: contain`) video frame into normalized device coordinates in `[0, 1]`.
 */
export function mapClientPointToNormalized(
  clientX: number,
  clientY: number,
  rect: ViewportRect,
  videoWidth: number,
  videoHeight: number,
): NormalizedPoint {
  if (rect.width <= 0 || rect.height <= 0 || videoWidth <= 0 || videoHeight <= 0) {
    return { xNorm: 0, yNorm: 0, inside: false };
  }

  const containerRatio = rect.width / rect.height;
  const videoRatio = videoWidth / videoHeight;

  let renderW: number;
  let renderH: number;
  let offsetX: number;
  let offsetY: number;

  if (containerRatio > videoRatio) {
    // Pillarbox (bars left & right)
    renderH = rect.height;
    renderW = renderH * videoRatio;
    offsetX = (rect.width - renderW) / 2;
    offsetY = 0;
  } else {
    // Letterbox (bars top & bottom)
    renderW = rect.width;
    renderH = renderW / videoRatio;
    offsetX = 0;
    offsetY = (rect.height - renderH) / 2;
  }

  const localX = clientX - rect.left - offsetX;
  const localY = clientY - rect.top - offsetY;

  const inside = localX >= 0 && localX <= renderW && localY >= 0 && localY <= renderH;
  const xNorm = Math.min(1, Math.max(0, localX / renderW));
  const yNorm = Math.min(1, Math.max(0, localY / renderH));

  return { xNorm, yNorm, inside };
}

const KEY_CODE_MAP: Record<string, number> = {
  Backspace: 67,
  Tab: 61,
  Enter: 66,
  Escape: 111,
  Space: 62,
  ArrowUp: 19,
  ArrowDown: 20,
  ArrowLeft: 21,
  ArrowRight: 22,
  Delete: 112,
  Home: 122,
  End: 123,
  PageUp: 92,
  PageDown: 93,
  Minus: 69,
  Equal: 70,
  BracketLeft: 71,
  BracketRight: 72,
  Backslash: 73,
  Semicolon: 74,
  Quote: 75,
  Slash: 76,
  Comma: 55,
  Period: 56,
};

/**
 * Maps browser KeyboardEvent.code to Android KeyEvent.KEYCODE_* integer values.
 */
export function domCodeToAndroidKeyCode(code: string): number | null {
  if (code in KEY_CODE_MAP) return KEY_CODE_MAP[code];
  if (code.startsWith('Key') && code.length === 4) {
    const ch = code.charCodeAt(3);
    if (ch >= 65 && ch <= 90) {
      return 29 + (ch - 65); // KEYCODE_A = 29 .. KEYCODE_Z = 54
    }
  }
  if (code.startsWith('Digit') && code.length === 6) {
    const ch = code.charCodeAt(5);
    if (ch >= 48 && ch <= 57) {
      return 7 + (ch - 48); // KEYCODE_0 = 7 .. KEYCODE_9 = 16
    }
  }
  return null;
}
