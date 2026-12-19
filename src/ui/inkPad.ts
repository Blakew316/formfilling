/**
 * The drawing pad in the signature dialog. Every pointer sample counts (coalesced events); a
 * stylus sets the width with its pressure while mouse and finger draw one width; once a pen
 * has touched the pad, fingers no longer draw on it (src/ui/palm.ts) until the dialog reopens.
 *
 * Strokes are kept as data and painted as filled outlines (src/engine/penInk.ts), so a colour
 * change repaints the whole signature in one ink. The canvas backing store is 3x its layout
 * size, and trimToInk (src/ui/ink.ts) turns it into the saved transparent PNG as before.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { inkOutline, outlinePath, strokeRadii } from '../engine/penInk';
import { strokeFromSamples, type Stroke } from './markup';
import { createPalmGuard, samplesOf } from './palm';

/** Base stroke width in CSS pixels. */
export const PAD_WIDTH = 2.2;
/** Backing store scale, so the saved ink stays crisp in print. */
export const PAD_RATIO = 3;
/** How far from each point, in CSS pixels, a stroke's corners are rounded (see smoothStroke). */
const PAD_ROUND = 3;

/** The filled outline of a pad stroke, in CSS pixels. */
export function padPath(stroke: Stroke): string {
  const radii = strokeRadii(PAD_WIDTH, stroke.points.length / 2, stroke.pressure ?? null);
  return outlinePath(inkOutline(stroke.points, radii, PAD_ROUND));
}

interface Live {
  pointer: number;
  left: number;
  top: number;
  trail: number[];
  /** Stylus pressure per sample; null for mouse and finger. */
  press: number[] | null;
  release: () => void;
}

/** Wires the pad onto `canvas` while `active`. Returns whether anything is drawn and a way to clear it. */
export function useInkPad(canvas: RefObject<HTMLCanvasElement | null>, active: boolean, color: string) {
  const [hasInk, setHasInk] = useState(false);
  const done = useRef<Path2D[]>([]);
  const current = useRef<Path2D | null>(null);
  const ink = useRef(color);
  ink.current = color;
  // Lives as long as the dialog: reopening it lets fingers draw again.
  const guard = useMemo(() => createPalmGuard(), []);

  const paint = useCallback(() => {
    const el = canvas.current;
    const c = el?.getContext('2d');
    if (!el || !c) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, el.width, el.height);
    c.setTransform(PAD_RATIO, 0, 0, PAD_RATIO, 0, 0);
    c.fillStyle = ink.current;
    for (const path of done.current) c.fill(path);
    if (current.current) c.fill(current.current);
  }, [canvas]);

  useEffect(() => {
    const el = canvas.current;
    if (!active || !el) return;
    el.width = el.offsetWidth * PAD_RATIO;
    el.height = el.offsetHeight * PAD_RATIO;
    done.current = [];
    current.current = null;
    setHasInk(false);
    paint();

    let live: Live | null = null;
    let raf = 0;
    const stroke = (l: Live) => strokeFromSamples(l.trail, l.press ?? undefined);
    const show = () => {
      raf = 0;
      current.current = live ? new Path2D(padPath(stroke(live))) : null;
      paint();
    };
    const end = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      cancelAnimationFrame(raf);
      raf = 0;
      live?.release();
      live = null;
      current.current = null;
    };
    const onDown = (e: PointerEvent) => {
      if (e.button > 0) return;
      // A pen landing drops a palm's stroke under way; a finger after a pen does not draw.
      if (!guard.press(e.pointerType)) return;
      if (live) return;
      e.preventDefault();
      const box = el.getBoundingClientRect();
      live = {
        pointer: e.pointerId,
        left: box.left,
        top: box.top,
        trail: [e.clientX - box.left, e.clientY - box.top],
        press: e.pointerType === 'pen' ? [e.pressure] : null,
        release: guard.track(e.pointerType, () => {
          end();
          paint();
        }),
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      raf = requestAnimationFrame(show);
    };
    const onMove = (e: PointerEvent) => {
      if (!live || e.pointerId !== live.pointer) return;
      for (const s of samplesOf(e)) {
        live.trail.push(s.clientX - live.left, s.clientY - live.top);
        live.press?.push(s.pressure);
      }
      if (!raf) raf = requestAnimationFrame(show);
    };
    const onUp = (e: PointerEvent) => {
      if (!live || e.pointerId !== live.pointer) return;
      const finished = e.type === 'pointerup' ? stroke(live) : null;
      end();
      if (finished) {
        done.current.push(new Path2D(padPath(finished)));
        setHasInk(true);
      }
      paint();
    };
    el.addEventListener('pointerdown', onDown);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      end();
    };
  }, [active, canvas, guard, paint]);

  // A new colour repaints every stroke, so the whole signature is one ink.
  useEffect(paint, [color, paint]);

  const clear = useCallback(() => {
    done.current = [];
    current.current = null;
    setHasInk(false);
    paint();
  }, [paint]);

  return { hasInk, clear };
}
