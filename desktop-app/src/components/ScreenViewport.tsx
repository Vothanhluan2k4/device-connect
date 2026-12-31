import React, { useEffect, useRef, useState } from 'react';
import { SystemAction, TouchAction } from '@shared/protocol';
import {
  computeFittedViewportSize,
  domCodeToAndroidKeyCode,
  mapClientPointToNormalized,
} from '../input/coordinateMapper';

interface ScreenViewportProps {
  canvasRef: React.RefObject<HTMLCanvasElement>;
  videoWidth: number;
  videoHeight: number;
  connected: boolean;
  onTouch: (action: 0 | 1 | 2 | 3, xNorm: number, yNorm: number) => void;
  onScroll: (xNorm: number, yNorm: number, deltaX: number, deltaY: number) => void;
  onKey: (action: 0 | 1, keyCode: number, metaState?: number) => void;
  onText: (text: string) => void;
  onSystemAction: (action: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9) => void;
  onPasteClipboard: () => void;
}

export function ScreenViewport({
  canvasRef,
  videoWidth,
  videoHeight,
  connected,
  onTouch,
  onScroll,
  onKey,
  onText,
  onSystemAction,
  onPasteClipboard,
}: ScreenViewportProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const pointerDownRef = useRef(false);
  const lastMoveSentAtRef = useRef(0);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      setBoxSize({ width: rect.width, height: rect.height });
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const effectiveVideoW = videoWidth || canvasRef.current?.width || 1080;
  const effectiveVideoH = videoHeight || canvasRef.current?.height || 1920;
  const fitted = computeFittedViewportSize(
    boxSize.width,
    boxSize.height,
    effectiveVideoW,
    effectiveVideoH,
  );

  const mapPointer = (e: React.PointerEvent<HTMLCanvasElement> | React.WheelEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return mapClientPointToNormalized(
      e.clientX,
      e.clientY,
      rect,
      effectiveVideoW,
      effectiveVideoH,
    );
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!connected) return;
    e.currentTarget.focus();

    if (e.button === 2) {
      e.preventDefault();
      onSystemAction(SystemAction.BACK);
      return;
    }
    if (e.button === 1) {
      e.preventDefault();
      onSystemAction(SystemAction.HOME);
      return;
    }
    if (e.button !== 0) return;

    const pt = mapPointer(e);
    if (!pt || !pt.inside) return;

    pointerDownRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    onTouch(TouchAction.DOWN, pt.xNorm, pt.yNorm);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!connected || !pointerDownRef.current) return;
    const now = performance.now();
    if (now - lastMoveSentAtRef.current < 16) return;
    lastMoveSentAtRef.current = now;

    const pt = mapPointer(e);
    if (!pt) return;
    onTouch(TouchAction.MOVE, pt.xNorm, pt.yNorm);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointerDownRef.current) return;
    pointerDownRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const pt = mapPointer(e);
    if (!pt) return;
    onTouch(TouchAction.UP, pt.xNorm, pt.yNorm);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!connected) return;
    e.preventDefault();
    const pt = mapPointer(e);
    if (!pt || !pt.inside) return;
    const dx = Math.max(-1, Math.min(1, e.deltaX / 240));
    const dy = Math.max(-1, Math.min(1, e.deltaY / 240));
    onScroll(pt.xNorm, pt.yNorm, dx, dy);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (!connected) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      onPasteClipboard();
      return;
    }

    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      onText(e.key);
      return;
    }

    const androidKey = domCodeToAndroidKeyCode(e.code);
    if (androidKey !== null) {
      e.preventDefault();
      onKey(0, androidKey, 0);
    }
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (!connected) return;
    const androidKey = domCodeToAndroidKeyCode(e.code);
    if (androidKey !== null) {
      onKey(1, androidKey, 0);
    }
  };

  return (
    <div ref={frameRef} className="viewport-frame">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label="Mirrored mobile device screen. Click or drag to touch, right-click for Back, type to input text."
        className="mirror-canvas"
        style={
          fitted.width > 0 && fitted.height > 0
            ? { width: `${fitted.width}px`, height: `${fitted.height}px` }
            : undefined
        }
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
      />
    </div>
  );
}
