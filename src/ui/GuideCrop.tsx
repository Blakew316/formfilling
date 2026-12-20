/**
 * Step by step's close-up: the page round a blank, rendered by pdf.js for its box at the screen's pixel ratio
 * (not the small page enlarged), with the blank outlined and the answers already on the page drawn on.
 *
 * Moving on must feel instant, so close-ups are drawn ahead: CropCache keeps the last few and draws the next
 * steps' while the person types. A step's close-up slides in over the last one; one not drawn yet keeps the
 * last one up, dimmed and unmarked, until it is (never an empty white box).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RenderTask } from 'pdfjs-dist';
import type { Field, Item, Rect } from '../engine/types';
import { viewportOf } from '../pdf/orient';
import { pdfjs } from '../pdf/pdfjs';
import type { OpenDocument } from './context';
import { asPrinted } from './fit';
import { cropRegion } from './guideSteps';
import { ItemMark } from './ItemMark';
import { itemFrame } from './ItemView';

/** A close-up's canvas holds at most this many pixels; past it phones run short of canvas memory. */
const MAX_CROP_PIXELS = 2_500_000;
/** Close-ups kept drawn: the one shown, the one before, and those ahead. */
const KEEP = 5;

export interface Shot {
  key: string;
  canvas: HTMLCanvasElement;
  region: Rect;
  scale: number;
}

type Size = { w: number; h: number };

/** Frees a canvas at once: iOS counts canvas memory until collection, and a zero-size canvas gives it back now. */
function discard(canvas: HTMLCanvasElement): void {
  canvas.width = canvas.height = 0;
  canvas.remove();
}

/** Close-ups drawn for one open document, most recently used last. */
export class CropCache {
  private shots = new Map<string, Shot>();
  private pending = new Map<string, { promise: Promise<Shot | null>; cancel: () => void }>();
  private pinned = new Set<string>();
  private ahead = 0;
  private disposed = false;

  constructor(private doc: Pick<OpenDocument, 'proxy' | 'pages'>) {}

  /** By what is drawn, not by blank id: a page edit that moves a blank draws it again. */
  key(field: Field, size: Size): string {
    const r = field.rect;
    return `${field.page}:${r.x.toFixed(1)},${r.y.toFixed(1)},${r.w.toFixed(1)},${r.h.toFixed(1)}:${field.kind === 'check' ? 'c' : 't'}@${Math.round(size.w)}x${Math.round(size.h)}`;
  }

  get(field: Field, size: Size): Shot | null {
    const key = this.key(field, size);
    const shot = this.shots.get(key);
    if (!shot) return null;
    this.shots.delete(key);
    this.shots.set(key, shot);
    return shot;
  }

  /** Shots on screen (shown, or sliding out) are never freed. */
  pin(keys: string[]): void {
    this.pinned = new Set(keys);
  }

  draw(field: Field, size: Size): Promise<Shot | null> {
    const key = this.key(field, size);
    const hit = this.get(field, size);
    if (hit) return Promise.resolve(hit);
    const running = this.pending.get(key);
    if (running) return running.promise;
    const page = this.doc.pages[field.page];
    if (!page || this.disposed) return Promise.resolve(null);
    let task: RenderTask | null = null;
    let cancelled = false;
    let canvas: HTMLCanvasElement | null = null;
    const promise = (async () => {
      try {
        const { region, scale } = cropRegion(field, page, size);
        const ratio = Math.min(window.devicePixelRatio || 1, 3);
        const px = Math.min(scale * ratio, Math.sqrt(MAX_CROP_PIXELS / (region.w * region.h)));
        const proxy = await this.doc.proxy.getPage(field.page + 1);
        if (cancelled) return null;
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(region.w * px));
        canvas.height = Math.max(1, Math.round(region.h * px));
        // Only the region is drawn: the shift moves it to the canvas's corner after the page's own transform.
        task = proxy.render({ canvas, viewport: viewportOf(proxy, px, page.turn), transform: [1, 0, 0, 1, -region.x * px, -region.y * px], annotationMode: pdfjs.AnnotationMode.ENABLE });
        await task.promise;
        if (cancelled || this.disposed) {
          discard(canvas);
          return null;
        }
        const shot: Shot = { key, canvas, region, scale };
        this.shots.set(key, shot);
        this.trim();
        return shot;
      } catch {
        // Cancelled (the document closed or changed); nothing to show.
        if (canvas) discard(canvas);
        return null;
      } finally {
        this.pending.delete(key);
      }
    })();
    this.pending.set(key, {
      promise,
      cancel: () => {
        cancelled = true;
        (task as RenderTask | null)?.cancel();
      },
    });
    return promise;
  }

  /**
   * Draws the steps ahead one after another, once the step's animation is over. A
   * later call replaces an earlier one's list.
   */
  prefetch(fields: Field[], size: Size, wait = 480): void {
    const run = ++this.ahead;
    void (async () => {
      // After the step's 0.3s slide: pdf.js paints on the main thread and would stall the animation.
      if (wait) await new Promise((done) => setTimeout(done, wait));
      for (const f of fields) {
        if (run !== this.ahead || this.disposed) return;
        await this.draw(f, size);
      }
    })();
  }

  private trim(): void {
    for (const [key, shot] of this.shots) {
      if (this.shots.size <= KEEP) break;
      if (this.pinned.has(key)) continue;
      discard(shot.canvas);
      this.shots.delete(key);
    }
  }

  /** Usable again after dispose (React runs an effect's cleanup and the effect again in development). */
  open(): void {
    this.disposed = false;
  }

  dispose(): void {
    this.disposed = true;
    this.ahead++;
    for (const p of this.pending.values()) p.cancel();
    this.pending.clear();
    for (const shot of this.shots.values()) discard(shot.canvas);
    this.shots.clear();
  }
}

/** A close-up on screen: its canvas, the blank's outline and the answers round it. */
interface Layer extends Shot {
  fieldId: string;
  page: number;
  rect: Rect;
}

/** Puts a cached canvas into this layer; it moves out of any layer that had it. */
function Canvas({ canvas }: { canvas: HTMLCanvasElement }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    host.current!.replaceChildren(canvas);
  }, [canvas]);
  return <div ref={host} className="guide-canvas" />;
}

/** `stale`: the last step's close-up held up while this one draws, dimmed. `marked`: the blank outlined. */
function ShotView({ layer, stale, marked, items, pageWidth, fields, className }: { layer: Layer; stale: boolean; marked: boolean; items: readonly Item[]; pageWidth: number; fields: ReadonlyMap<string, Field>; className: string }) {
  const k = layer.scale;
  const { region, rect } = layer;
  // What is on the page in this close-up, as it will print: answers, ticks, ink, markup. Not the answer being asked for.
  const shown = items.filter((it) => {
    if (it.page !== layer.page || it.fieldId === layer.fieldId) return false;
    const r = itemFrame(it);
    return r.x < region.x + region.w && r.x + r.w > region.x && r.y < region.y + region.h && r.y + r.h > region.y;
  });
  const w = region.w * k;
  const h = region.h * k;
  return (
    <div className={`guide-shot ${className}${stale ? ' is-stale' : ''}`} style={{ width: w, height: h, left: `calc(50% - ${w / 2}px)`, top: `calc(50% - ${h / 2}px)` }}>
      <Canvas canvas={layer.canvas} />
      <div className="guide-items" style={{ left: -region.x * k, top: -region.y * k }}>
        {shown.map((it) => (
          <ItemMark key={it.id} item={it.type === 'text' ? asPrinted(it, it.fieldId ? fields.get(it.fieldId) : undefined, pageWidth) : it} zoom={k} className="guide-item" />
        ))}
      </div>
      {marked && <span className="guide-mark" style={{ left: (rect.x - region.x) * k - 3, top: (rect.y - region.y) * k - 2, width: rect.w * k + 6, height: rect.h * k + 4 }} />}
    </div>
  );
}

interface Props {
  field: Field;
  /** The steps after this one, drawn ahead. */
  upcoming: Field[];
  /** The sheet is up and still: drawing ahead may start. */
  settled: boolean;
  cache: CropCache;
  /** 1 moving on, -1 going back: the side the next close-up slides in from. */
  dir: 1 | -1;
  items: readonly Item[];
  fields: ReadonlyMap<string, Field>;
  pageWidth: number;
  /** The first close-up is up (the guide waits for it before it rises, when it opened by itself). */
  onShown: () => void;
}

export function Crop({ field, upcoming, settled, cache, dir, items, fields, pageWidth, onShown }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [cur, setCur] = useState<Layer | null>(null);
  const current = useRef<Layer | null>(null);
  const [out, setOut] = useState<{ layer: Layer; dir: 1 | -1 } | null>(null);
  const shownOnce = useRef(false);
  const ready = useRef(onShown);
  ready.current = onShown;

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize((was) => (was && Math.abs(was.w - r.width) < 1 && Math.abs(was.h - r.height) < 1 ? was : { w: r.width, h: r.height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Before paint: a close-up drawn ahead replaces the last one in the same frame the step changes.
  useLayoutEffect(() => {
    if (!size || size.w < 8 || size.h < 8) return;
    let live = true;
    const show = (shot: Shot) => {
      const was = current.current;
      if (!live || (was?.key === shot.key && was.fieldId === field.id)) return;
      const next = { ...shot, fieldId: field.id, page: field.page, rect: field.rect };
      current.current = next;
      // A new step slides in over the last; a resize or a redraw of the same step just swaps.
      setOut(was && was.fieldId !== field.id ? { layer: was, dir } : null);
      setCur(next);
    };
    const hit = cache.get(field, size);
    // Keyboard and step changes come in bursts; a close-up not drawn yet waits for the last of them.
    const timer = hit ? 0 : window.setTimeout(() => void cache.draw(field, size).then((s) => s && show(s)), 40);
    if (hit) show(hit);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [cache, field, size]);

  // The first list after the rise is drawn at once: no step is sliding yet. Later ones wait out the step's slide.
  const primed = useRef(false);
  useEffect(() => {
    if (!settled || !size || size.w < 8 || size.h < 8) return;
    cache.prefetch(upcoming, size, primed.current ? 480 : 0);
    primed.current = true;
    // `upcoming` follows `field`; drawing again for a new list alone would only restart the same prefetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cache, settled, field, size]);

  useEffect(() => {
    cache.pin([cur?.key, out?.layer.key].filter((k): k is string => !!k));
  }, [cache, cur, out]);

  useEffect(() => {
    if (!out) return;
    const t = window.setTimeout(() => setOut(null), 320);
    return () => window.clearTimeout(t);
  }, [out]);

  useEffect(() => {
    if (cur && !shownOnce.current) {
      shownOnce.current = true;
      ready.current();
    }
  }, [cur]);

  const stale = !!cur && cur.fieldId !== field.id;
  return (
    <div ref={box} className={`guide-crop${cur ? '' : ' is-empty'}`} aria-hidden="true">
      {out && !stale && <ShotView key={`out-${out.layer.key}`} layer={out.layer} stale={false} marked={false} items={items} fields={fields} pageWidth={pageWidth} className={out.dir > 0 ? 'is-out-fwd' : 'is-out-back'} />}
      {cur && (
        <ShotView
          key={cur.key}
          layer={cur}
          stale={stale}
          marked={!stale}
          items={items}
          fields={fields}
          pageWidth={pageWidth}
          className={out && !stale ? (out.dir > 0 ? 'is-in-fwd' : 'is-in-back') : ''}
        />
      )}
    </div>
  );
}
