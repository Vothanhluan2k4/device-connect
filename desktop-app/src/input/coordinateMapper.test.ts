import { describe, expect, it } from 'vitest';
import {
  computeFittedViewportSize,
  domCodeToAndroidKeyCode,
  mapClientPointToNormalized,
} from './coordinateMapper';

describe('coordinateMapper', () => {
  it('fits both portrait and landscape frames cleanly inside laptop stage without cropping', () => {
    // Portrait phone (496x1088) inside wide laptop viewport (916x690)
    const portrait = computeFittedViewportSize(916, 690, 496, 1088);
    expect(portrait.height).toBeLessThanOrEqual(690);
    expect(portrait.width).toBeLessThanOrEqual(916);
    expect(portrait.height).toBe(690);
    expect(portrait.width).toBe(314);

    // Landscape phone (1088x496) inside same viewport (916x690)
    const landscape = computeFittedViewportSize(916, 690, 1088, 496);
    expect(landscape.width).toBe(916);
    expect(landscape.height).toBeLessThanOrEqual(690);
    expect(landscape.height).toBe(417);
  });
  it('accounts for pillarbox margins when rendering portrait phone in wide laptop window', () => {
    // Container 1000x1000, video 500x1000 -> rendered rect is 500x1000 centered at x=[250..750]
    const rect = { left: 0, top: 0, width: 1000, height: 1000 };

    const leftBar = mapClientPointToNormalized(100, 500, rect, 500, 1000);
    expect(leftBar.inside).toBe(false);

    const center = mapClientPointToNormalized(500, 500, rect, 500, 1000);
    expect(center.inside).toBe(true);
    expect(center.xNorm).toBeCloseTo(0.5, 4);
    expect(center.yNorm).toBeCloseTo(0.5, 4);

    const topRight = mapClientPointToNormalized(750, 0, rect, 500, 1000);
    expect(topRight.inside).toBe(true);
    expect(topRight.xNorm).toBeCloseTo(1.0, 4);
    expect(topRight.yNorm).toBeCloseTo(0.0, 4);
  });

  it('accounts for letterbox margins when rendering landscape phone in tall container', () => {
    // Container 800x800, video 1600x800 -> rendered rect is 800x400 centered at y=[200..600]
    const rect = { left: 10, top: 20, width: 800, height: 800 };
    const topLeftOfVideo = mapClientPointToNormalized(10, 220, rect, 1600, 800);
    expect(topLeftOfVideo.inside).toBe(true);
    expect(topLeftOfVideo.xNorm).toBeCloseTo(0, 4);
    expect(topLeftOfVideo.yNorm).toBeCloseTo(0, 4);
  });

  it('maps DOM keyboard codes to Android KeyEvent keycodes', () => {
    expect(domCodeToAndroidKeyCode('Enter')).toBe(66);
    expect(domCodeToAndroidKeyCode('Backspace')).toBe(67);
    expect(domCodeToAndroidKeyCode('KeyA')).toBe(29);
    expect(domCodeToAndroidKeyCode('KeyZ')).toBe(54);
    expect(domCodeToAndroidKeyCode('Digit0')).toBe(7);
    expect(domCodeToAndroidKeyCode('Digit9')).toBe(16);
  });
});
