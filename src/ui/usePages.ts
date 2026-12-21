/**
 * Page tools for the editor: turning, deleting, moving and inserting pages, the page navigator,
 * and "Initial every page".
 *
 * A page edit rewrites the PDF (src/engine/pageEdit.ts), moves placed items with their pages
 * (src/engine/pages.ts), stores both in the library and reopens the document. It is one step in
 * the editor's ordinary undo history: each content snapshot on either side of a page edit is
 * tied to the file it belongs to, and undo or redo onto a snapshot tied to a different file
 * reopens that file first, so placed items always land on the pages they were placed on.
 */
import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type RefObject } from 'react';
import { filePlan, focusAfter, isIdentity, itemBox, planFor, remapItems, withTurns, type PageOp } from '../engine/pages';
import { remapSkipped } from '../engine/blanks';
import type { ImageItem } from '../engine/types';
import type { Content, EditorAction, EditorState } from '../state/editor';
import { replaceFile } from '../state/library';
import { remapParked, withPlaces } from '../state/places';
import type { Saved, SavedInk } from '../state/storage';
import { readSeal } from '../pdf/seal';
import type { OpenDocument } from './context';
import { openDocument } from './openDocument';
import { textWidth } from './textMetrics';

interface Options {
  doc: OpenDocument;
  setDoc: (doc: OpenDocument) => void;
  live: MutableRefObject<{ state: EditorState; saved: Saved }>;
  dispatch: Dispatch<EditorAction>;
  scroller: RefObject<HTMLDivElement | null>;
  /** Writes pending content to the library. */
  flush: () => Promise<void>;
  notify: (message: string) => void;
  requestInk: (role: ImageItem['role'], then?: (ink: SavedInk) => void) => void;
  /** True while a dialog has the keyboard. */
  modal: boolean;
}

const MAX_INSERT = 80 * 1024 * 1024;

/** Confirmation for edits whose result is not obvious at a glance. `sealLost`: the inserted PDF was digitally signed. */
function describe(op: PageOp, sealLost: boolean): string | null {
  if (op.type === 'delete') return op.pages.length === 1 ? `Page ${op.pages[0] + 1} deleted` : `${op.pages.length} pages deleted`;
  if (op.type === 'blank') return `Blank page added as page ${op.at + 1}`;
  if (op.type === 'insert') {
    const what = `Inserted ${op.count} ${op.count === 1 ? 'page' : 'pages'} at page ${op.at + 1}`;
    return sealLost ? `${what} · its digital seal is not kept` : what;
  }
  return null;
}

export const SEALED_MESSAGE = 'Sealed PDF. Page edits would void its signature.';

/** Thumbnails per file revision, so moving pages around does not redraw them. */
export type ThumbCache = WeakMap<Uint8Array, (string | undefined)[]>;

export function usePages({ doc, setDoc, live, dispatch, scroller, flush, notify, requestInk, modal }: Options) {
  const [current, setCurrent] = useState(0);
  const currentRef = useRef(0);
  currentRef.current = current;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const docRef = useRef(doc);
  docRef.current = doc;
  const revisions = useRef(new WeakMap<Content, Uint8Array>());
  const thumbs = useRef<ThumbCache>(new WeakMap());
  const focusNext = useRef<number | null>(null);
  const opened = useRef(doc);

  const pageElement = useCallback((index: number) => scroller.current?.querySelector<HTMLElement>(`[data-page="${index}"]`) ?? null, [scroller]);

  const goTo = useCallback(
    (index: number, smooth = false) => {
      const el = scroller.current;
      const count = docRef.current.pages.length;
      const target = Math.min(Math.max(0, index), count - 1);
      const page = pageElement(target);
      if (!el || !page) return;
      const top = el.scrollTop + page.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
      el.scrollTo({ top, behavior: smooth && Math.abs(target - currentRef.current) < 3 ? 'smooth' : 'auto' });
      setCurrent(target);
    },
    [pageElement, scroller],
  );

  // The page under a line a third of the way down the view is the current page.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const pages = el.querySelectorAll<HTMLElement>('[data-page]');
      if (!pages.length) return;
      const box = el.getBoundingClientRect();
      const line = box.top + Math.min(box.height / 3, 240);
      let lo = 0;
      let hi = pages.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (pages[mid].getBoundingClientRect().top <= line) lo = mid;
        else hi = mid - 1;
      }
      setCurrent(lo);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    measure();
    return () => {
      el.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [scroller, doc]);

  // After a page edit, bring the edited page into view once the new pages are laid out.
  useEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    requestAnimationFrame(() => goTo(target));
  }, [doc, goTo]);

  // Superseded documents are released once their pages have re-rendered from the new one.
  const release = useCallback((old: OpenDocument) => {
    setTimeout(() => void old.proxy.loadingTask.destroy(), 4000);
  }, []);
  useEffect(
    () => () => {
      // The document the editor opened with belongs to App, which releases it on close.
      if (docRef.current !== opened.current) void docRef.current.proxy.loadingTask.destroy();
    },
    [],
  );

  /**
   * Opens `bytes` as the document and, in the same render, applies `commit` to the editor; then stores
   * the file and the content `commit` returns, recording how the new file's pages are shown (Content.turns)
   * and where the blanks it names are on them (Content.places).
   * `commit` is given the new document and returns null when the edit no longer applies.
   */
  const swap = useCallback(
    async (bytes: Uint8Array, commit: (next: OpenDocument) => Content | null) => {
      const old = docRef.current;
      const next = await openDocument(old.id, old.name, bytes);
      let thumb: string | undefined;
      try {
        const { renderThumb } = await import('../pdf/pdfjs');
        thumb = await renderThumb(next.proxy, undefined, 1, next.pages[0]?.turn);
      } catch {
        // The library keeps its previous preview.
      }
      const content = commit(next);
      if (!content) return release(next);
      setDoc(next);
      release(old);
      await replaceFile(old.id, bytes, withPlaces(withTurns(content, next.pages), next.fields), next.pages.length, thumb, next.sealed);
    },
    [release, setDoc],
  );

  const guard = useCallback(
    async (step: () => Promise<void>) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        await flush();
        await step();
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Couldn’t change the pages.');
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [flush, notify],
  );

  /** True (and says why) when the document's pages must not change. */
  const locked = useCallback(() => {
    const d = docRef.current;
    // A rewritten file would be stored without its password, so protected files keep their pages.
    if (d.password !== undefined) {
      notify('Protected PDF. Page edits are off.');
      return true;
    }
    if (!d.sealed) return false;
    notify(SEALED_MESSAGE);
    return true;
  }, [notify]);

  /** Applies a page edit. `insert` is the PDF an insert edit takes its pages from. */
  const run = useCallback(
    (op: PageOp, insert?: Uint8Array) => {
      const d = docRef.current;
      if (locked()) return;
      if (op.type === 'delete' && op.pages.length >= d.pages.length) return notify('A document needs at least one page.');
      const plan = planFor(op, d.pages.length);
      if (isIdentity(plan, d.pages.length)) return;
      void guard(async () => {
        const { applyPagePlan } = await import('../engine/pageEdit');
        const bytes = await applyPagePlan(d.bytes, filePlan(plan, d.pages), insert);
        // The new file's pages may be shown turned differently (a page turned by hand is shown as the file says).
        const move = (c: Content, next: OpenDocument): Content => {
          // Places carried for blanks this session did not find move with their pages too (src/state/places.ts).
          const { parked: carried, ...rest } = c;
          const parked = remapParked(carried, plan);
          const moved = { ...rest, items: remapItems(c.items, plan, d.pages, (it) => itemBox(it, textWidth)), ...(c.skipped && { skipped: remapSkipped(c.skipped, plan) }), ...(parked && { parked }) };
          const after = withTurns(moved, next.pages);
          revisions.current.set(c, d.bytes);
          revisions.current.set(after, bytes);
          return after;
        };
        const old = thumbs.current.get(d.bytes);
        if (old) thumbs.current.set(bytes, plan.map((p) => (p.from === 'doc' && p.turn === 0 ? old[p.index] : undefined)));
        focusNext.current = focusAfter(op, plan.length);
        await swap(bytes, (next) => {
          const before = live.current.state.present;
          const after = move(before, next);
          dispatch({ type: 'edit', select: null, editing: null, update: (c) => (c === before ? after : move(c, next)) });
          return after;
        });
        const done = describe(op, !!insert && (await readSeal(insert)).sealed);
        if (done) notify(done);
      });
    },
    [dispatch, guard, live, locked, notify, swap],
  );

  /** Inserts the pages of a PDF file so its first page lands at position `at`. */
  const insertFile = useCallback(
    async (file: File, at: number) => {
      if (locked()) return;
      if (file.size > MAX_INSERT) return notify('File is over 80 MB.');
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const { countPages } = await import('../engine/pageEdit');
        const count = await countPages(bytes);
        run({ type: 'insert', at, count }, bytes);
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Couldn’t read that PDF.');
      }
    },
    [locked, notify, run],
  );

  /** Undo or redo, reopening the file a snapshot belongs to when a page edit is crossed. */
  const step = useCallback(
    (direction: 'undo' | 'redo') => {
      if (busyRef.current) return;
      const s = live.current.state;
      const target = direction === 'undo' ? s.past[s.past.length - 1] : s.future[0];
      if (!target) return;
      const bytes = revisions.current.get(target);
      if (!bytes || bytes === docRef.current.bytes) return dispatch({ type: direction });
      focusNext.current = currentRef.current;
      void guard(() =>
        swap(bytes, () => {
          // Anything edited while the file was opening changes what undo would reach; then this undo is dropped.
          const now = live.current.state;
          if ((direction === 'undo' ? now.past[now.past.length - 1] : now.future[0]) !== target) return null;
          dispatch({ type: direction });
          return target;
        }),
      );
    },
    [dispatch, guard, live, swap],
  );
  const undo = useCallback(() => step('undo'), [step]);
  const redo = useCallback(() => step('redo'), [step]);

  const initialAll = useCallback(() => {
    const { saved } = live.current;
    if (!saved.initials) return requestInk('initials', () => setTimeout(initialAll, 0));
    void guard(async () => {
      const { initialEveryPage } = await import('./initialEvery');
      const d = docRef.current;
      const result = await initialEveryPage(d, live.current.state.present.items, live.current.saved.initials!, live.current.saved.profile);
      if (!result.items.length) return notify('Every page has initials');
      dispatch({ type: 'edit', select: null, editing: null, update: (c) => ({ ...c, items: [...c.items, ...result.items] }) });
      notify(`Initialed ${result.pages} ${result.pages === 1 ? 'page' : 'pages'}${result.covered ? ` · ${result.covered} over content, check ${result.covered === 1 ? 'it' : 'them'}` : ''}`);
    });
  }, [dispatch, guard, live, notify, requestInk]);

  // PageUp / PageDown step through pages; Home / End jump to the first and last.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (modal || e.altKey || e.metaKey || e.ctrlKey || target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const last = docRef.current.pages.length - 1;
      const to = e.key === 'PageDown' ? current + 1 : e.key === 'PageUp' ? current - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
      if (to === null) return;
      e.preventDefault();
      goTo(to);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, goTo, modal]);

  return { current, count: doc.pages.length, busy, goTo, run, insertFile, locked, undo, redo, initialAll, thumbs: thumbs.current };
}
