/**
 * The page rail beside the document: the page navigator (current page while scrolling, type a
 * number to jump, previous and next), and when opened, page thumbnails to turn, delete, drag
 * into a new order, plus inserting a blank page or another PDF after the current page.
 * Every change goes through usePages, which refuses digitally sealed documents.
 */
import { useEffect, useReducer, useRef, useState, type FormEvent, type MutableRefObject, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { moveForDrop } from '../engine/pages';
import type { PageInfo } from '../engine/types';
import { renderThumb } from '../pdf/pdfjs';
import { useWorkspace } from './context';
import { Icon } from './Icons';
import type { ThumbCache, usePages } from './usePages';

type Pages = ReturnType<typeof usePages>;

/** CSS width of a thumbnail; rendered at up to twice that for sharp screens. */
const THUMB_WIDTH = 132;

function PageNav({ pages }: { pages: Pages }) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number.parseInt(draft ?? '', 10);
    if (n) pages.goTo(n - 1);
    setDraft(null);
    input.current?.blur();
  };
  return (
    <form className="pagenav" onSubmit={submit}>
      {/* The label is the box's size; on a touch screen it takes taps round the box too (touch.css). */}
      <label className="pagenav-box">
        <input
          ref={input}
          className="pagenav-input"
          inputMode="numeric"
          aria-label={`Page number, 1 to ${pages.count}`}
          title="Go to page"
          value={draft ?? String(pages.current + 1)}
          onFocus={(e) => {
            setDraft(String(pages.current + 1));
            requestAnimationFrame(() => e.target.select());
          }}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 5))}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
        />
      </label>
      <span className="pagenav-count">/ {pages.count}</span>
    </form>
  );
}

function thumbsFor(cache: ThumbCache, bytes: Uint8Array): (string | undefined)[] {
  let list = cache.get(bytes);
  if (!list) cache.set(bytes, (list = []));
  return list;
}

interface ThumbProps {
  page: PageInfo;
  pages: Pages;
  marks: { initials: boolean; signed: boolean };
  dragging: boolean;
  onDragStart: (index: number, e: ReactPointerEvent) => void;
  onKeyMove: (index: number, e: ReactKeyboardEvent) => void;
  suppressClick: MutableRefObject<boolean>;
  onPicked: () => void;
}

function Thumb({ page, pages, marks, dragging, onDragStart, onKeyMove, suppressClick, onPicked }: ThumbProps) {
  const { doc } = useWorkspace();
  const index = page.index;
  const list = thumbsFor(pages.thumbs, doc.bytes);
  const src = list[index];
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const item = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (list[index]) return;
    let cancelled = false;
    const el = item.current!;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        renderThumb(doc.proxy, THUMB_WIDTH * Math.min(2, window.devicePixelRatio || 1), index + 1, doc.pages[index]?.turn)
          .then((url) => {
            list[index] = url;
            if (!cancelled) redraw();
          })
          .catch(() => undefined);
      },
      { root: el.closest('.thumbs'), rootMargin: '600px 0px' },
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [doc.proxy, list, index]);

  const current = pages.current === index;
  const n = index + 1;
  return (
    <li ref={item} className={`thumb${current ? ' is-current' : ''}${dragging ? ' is-dragging' : ''}`} data-thumb={index}>
      <button
        className="thumb-sheet"
        style={{ aspectRatio: `${page.width} / ${page.height}` }}
        aria-label={`Page ${n}`}
        aria-current={current ? 'page' : undefined}
        title="Drag to reorder · Alt+↑/↓ to move"
        onClick={() => {
          if (suppressClick.current) return;
          pages.goTo(index, true);
          onPicked();
        }}
        onPointerDown={(e) => onDragStart(index, e)}
        onKeyDown={(e) => onKeyMove(index, e)}
      >
        {src ? <img src={src} alt="" draggable={false} /> : <span className="thumb-blank" />}
        {(marks.initials || marks.signed) && (
          <span className="thumb-marks" aria-hidden="true">
            {marks.signed && <Icon name="signature" size={12} />}
            {marks.initials && <Icon name="initials" size={12} />}
          </span>
        )}
      </button>
      <div className="thumb-bar">
        <span className="thumb-num">{n}</span>
        <button className="thumb-act" aria-label={`Rotate page ${n} left`} title="Rotate left" disabled={pages.busy} onClick={() => pages.run({ type: 'rotate', page: index, by: -90 })}>
          <Icon name="rotateCcw" size={15} />
        </button>
        <button className="thumb-act" aria-label={`Rotate page ${n} right`} title="Rotate right" disabled={pages.busy} onClick={() => pages.run({ type: 'rotate', page: index, by: 90 })}>
          <Icon name="rotateCw" size={15} />
        </button>
        <button className="thumb-act is-danger" aria-label={`Delete page ${n}`} title="Delete page" disabled={pages.busy} onClick={() => pages.run({ type: 'delete', pages: [index] })}>
          <Icon name="trash" size={15} />
        </button>
      </div>
    </li>
  );
}

export function PageStrip({ pages, open, onToggle }: { pages: Pages; open: boolean; onToggle: () => void }) {
  const { doc, state } = useWorkspace();
  const list = useRef<HTMLOListElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState<{ from: number; slot: number; top: number } | null>(null);
  const suppressClick = useRef(false);
  const refocus = useRef<number | null>(null);

  // Keep the current page's thumbnail in view while the document scrolls.
  useEffect(() => {
    if (!open || drag) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-thumb="${pages.current}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, pages.current, drag]);

  // A page moved from the keyboard keeps focus at its new position.
  useEffect(() => {
    if (refocus.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-thumb="${refocus.current}"] .thumb-sheet`)?.focus();
    refocus.current = null;
  }, [doc]);

  const slotAt = (y: number) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('.thumb') ?? [])];
    const box = list.current!.getBoundingClientRect();
    for (let i = 0; i < items.length; i++) {
      const r = items[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return { slot: i, top: r.top - box.top + list.current!.scrollTop - 6 };
    }
    const last = items[items.length - 1]?.getBoundingClientRect();
    return { slot: items.length, top: (last ? last.bottom - box.top : 0) + list.current!.scrollTop + 4 };
  };

  const startDrag = (from: number, e: ReactPointerEvent) => {
    if (e.button !== 0 || pages.busy) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const touch = e.pointerType === 'touch';
    let active = false;
    let armed = !touch;
    // On touch a drag starts with a short hold, so a swipe still scrolls the list.
    const hold = touch ? setTimeout(() => (armed = true), 320) : 0;
    let lastY = y0;
    let scrolling = 0;
    const autoscroll = () => {
      const el = list.current;
      if (!el || !active) return;
      const box = el.getBoundingClientRect();
      const speed = lastY < box.top + 48 ? -14 : lastY > box.bottom - 48 ? 14 : 0;
      if (speed) {
        el.scrollTop += speed;
        setDrag({ from, ...slotAt(lastY) });
      }
      scrolling = requestAnimationFrame(autoscroll);
    };
    const move = (ev: PointerEvent) => {
      lastY = ev.clientY;
      if (!active) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        if (!armed || pages.locked()) return stop();
        active = true;
        scrolling = requestAnimationFrame(autoscroll);
      }
      ev.preventDefault();
      setDrag({ from, ...slotAt(ev.clientY) });
    };
    const blockScroll = (ev: TouchEvent) => {
      if (active || armed) ev.preventDefault();
    };
    const stop = () => {
      clearTimeout(hold);
      cancelAnimationFrame(scrolling);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('touchmove', blockScroll);
      setDrag(null);
    };
    const up = (ev: PointerEvent) => {
      const wasActive = active;
      stop();
      if (!wasActive) return;
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      const op = moveForDrop(from, slotAt(ev.clientY).slot);
      if (op) pages.run(op);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    if (touch) window.addEventListener('touchmove', blockScroll, { passive: false });
  };

  const keyMove = (index: number, e: ReactKeyboardEvent) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    e.stopPropagation();
    const to = index + (e.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= doc.pages.length) return;
    refocus.current = to;
    pages.run({ type: 'move', from: index, to });
  };

  // On a phone the open rail covers the document, so picking a page closes it.
  const closeIfNarrow = () => {
    if (window.matchMedia('(max-width: 900px)').matches) onToggle();
  };

  const marks = doc.pages.map(() => ({ initials: false, signed: false }));
  for (const it of state.present.items) {
    if (it.type !== 'image' || !marks[it.page]) continue;
    if (it.role === 'initials') marks[it.page].initials = true;
    else marks[it.page].signed = true;
  }
  const at = pages.current + 1;
  const here = doc.pages[pages.current] ?? doc.pages[0];

  return (
    <nav className={`pagebar${open ? ' is-open' : ''}${pages.busy ? ' is-busy' : ''}`} aria-label="Pages">
      <div className="pagebar-head">
        <button className="icon-button pagebar-toggle" aria-label={open ? 'Hide pages' : 'Show pages'} aria-expanded={open} title={open ? 'Hide pages' : 'Pages'} onClick={onToggle}>
          <Icon name="pages" />
        </button>
        {open && <span className="pagebar-title">Pages</span>}
        {!open && (
          <button className="icon-button pagebar-step" aria-label="Previous page" title="Previous page (PageUp)" disabled={pages.current === 0} onClick={() => pages.goTo(pages.current - 1, true)}>
            <Icon name="up" />
          </button>
        )}
        <PageNav pages={pages} />
        {!open && (
          <button className="icon-button pagebar-step" aria-label="Next page" title="Next page (PageDown)" disabled={pages.current >= pages.count - 1} onClick={() => pages.goTo(pages.current + 1, true)}>
            <Icon name="down" />
          </button>
        )}
      </div>
      {open && (
        <>
          <ol ref={list} className="thumbs">
            {doc.pages.map((p) => (
              <Thumb key={p.index} page={p} pages={pages} marks={marks[p.index]} dragging={drag?.from === p.index} onDragStart={startDrag} onKeyMove={keyMove} suppressClick={suppressClick} onPicked={closeIfNarrow} />
            ))}
            {drag && <li className="thumb-drop" aria-hidden="true" style={{ top: drag.top }} />}
          </ol>
          <div className="pagebar-foot">
            <span className="pagebar-where">After page {at}</span>
            <button className="button button-quiet" disabled={pages.busy} onClick={() => pages.run({ type: 'blank', at, width: here.width, height: here.height })}>
              <Icon name="pagePlus" size={17} />
              Blank page
            </button>
            <button
              className="button button-quiet"
              disabled={pages.busy}
              onClick={() => {
                if (!pages.locked()) file.current?.click();
              }}
            >
              <Icon name="fileIn" size={17} />
              Insert PDF
            </button>
            <input
              ref={file}
              type="file"
              accept="application/pdf,.pdf"
              hidden
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                e.target.value = '';
                if (chosen) void pages.insertFile(chosen, at);
              }}
            />
          </div>
        </>
      )}
    </nav>
  );
}
