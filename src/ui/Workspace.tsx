/**
 * The editing screen. Owns the actions (fill a blank, Auto-fill, place, download)
 * and provides them to the page and panel components through context.
 * Download, Print and Share first list the person's blanks still empty and the answers too long for
 * their blank (BlankCheck); Send lists the long answers.
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { blankValueFor, isOthersFor, learnsFrom, ownerOf, planAutofill, planFormFill, spreadTo } from '../engine/autofill';
import { openBlanks, widgetCounts, type OpenBlank } from '../engine/blanks';
import { withTurns } from '../engine/pages';
import { EMPTY_PROFILE } from '../engine/profile';
import type { Field, ImageItem, Item, TextItem } from '../engine/types';
import { isMarkupTool, newId, useEditor, withFilled, type Content } from '../state/editor';
import { saveContent, setLeft } from '../state/library';
import { createAutosave, type SaveState } from '../state/autosave';
import { withPlaces } from '../state/places';
import type { FormatContext } from './format';
import { clearSaved, type Saved, type SavedInk } from '../state/storage';
import { Ctx, type OpenDocument, type WorkspaceContext } from './context';
import { checkForField, clampToPage, formatContext, inkForField, itemForTool, relaidText, textForField, textsForField } from './fill';
import { withInk } from './inkColor';
import { itemFrame } from './ItemView';
import { moveItem, placedByHand, shiftInside } from './markup';
import { Icon } from './Icons';
import { PageView } from './PageView';
import { PageStrip } from './PageStrip';
import { usePages } from './usePages';
import { Sidebar, SidebarScrim, XFA_LINE } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';
import { JarvisMark } from './Jarvis';
import { displayName } from './Landing';
import { SignatureDialog } from './SignatureDialog';
import { evenLines, laidTexts, longAnswers, spills } from './fit';
import { deliver } from './output';
import { BlankCheck } from './BlankCheck';
import { RecordToggle } from './RecordToggle';
import { spotsFrom, type Spot } from './tabOrder';
import { useOtherWindow } from './useOtherWindow';
import { coarsePointer, useTypingZoom } from './useTypingZoom';
import { Guide, type GuideHandle } from './Guide';
import { createGuideFocus } from './guideFocus';
import { useGuideStage } from './useGuideStage';
import { useAnswer } from './useAnswer';
import { keepFocus } from './press';
import { guideSteps, skippedSteps } from './guideSteps';
import { useNativeWorkspace } from '../native/useNative';
import { isNative, useNativeActions } from '../native/bridge';

const SendDialog = lazy(() => import('../sign/SendDialog'));

interface Props {
  doc: OpenDocument;
  /** Saved content when reopening a document from the library. */
  initial?: Content;
  saved: Saved;
  updateSaved: (patch: Partial<Saved>) => void;
  onClose: () => void;
  /** A blank to go to once the document is open (picked in the library's check before export). */
  focus?: string;
  /** A message from outside the editor, shown as its toast. */
  notice?: string | null;
}

const TOOL_HINT = {
  text: 'Click to place text',
  date: 'Click to place date',
  check: 'Click to place check',
  signature: 'Click to sign',
  initials: 'Click to initial',
  strike: 'Drag across text to strike',
  highlight: 'Drag to highlight',
  whiteout: 'Drag to cover',
  redact: 'Drag to redact',
  pen: 'Draw on the page',
};

/** The hint for a tool, worded for a finger on touch screens. */
function toolHint(tool: keyof typeof TOOL_HINT): string {
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return touch ? TOOL_HINT[tool].replace(/^Click/, 'Tap') : TOOL_HINT[tool];
}

/** Whether the page rail starts open; remembered per browser. */
const PAGES_KEY = 'suitup.pages';
function pagesOpenPref(): boolean {
  try {
    return localStorage.getItem(PAGES_KEY) === 'open' && window.matchMedia('(min-width: 901px)').matches;
  } catch {
    return false;
  }
}

/** A message longer than this does not fit the two lines of the phone's top row, so it shows under the row (app.css). */
const ROW_CHARS = 44;

/** Blanks that take typed text; ticks, signatures and initials are placed by pressing the blank. */
const typedKind = (kind: Field['kind']) => kind !== 'check' && kind !== 'signature' && kind !== 'initials';

/** "Filled 3" for an answer copied to the blanks that repeat it, with how many are too long for theirs. */
function filledNote(copies: { items: TextItem[]; long: number }, more: number, suffix = ''): string {
  return `Filled ${new Set(copies.items.map((it) => it.fieldId)).size + more}${suffix}${copies.long ? ` · ${copies.long} too long` : ''}`;
}

export function Workspace({ doc: opened, initial, saved, updateSaved, onClose, focus, notice }: Props) {
  // Page edits replace the open document (src/ui/usePages.ts); everything below reads the current one.
  const [doc, setDoc] = useState(opened);
  // What is placed records how the pages are shown (Content.turns), so it lands on the same spots when reopened.
  const [state, dispatch] = useEditor(withTurns(initial ?? { items: [], formValues: {} }, opened.pages));
  const [factor, setFactor] = useState(1);
  const [fit, setFit] = useState(1);
  const [toast, setToast] = useState<string | null>(null);
  // Said by the app around the editor (a signed return, a refused save): shown as the editor's own toast, never a second one on top.
  useEffect(() => {
    if (notice) setToast(notice);
  }, [notice]);
  // An XFA-only form shows Adobe's "Please wait..." page. The panel says why, but on a phone the panel is a closed
  // sheet and in the app it is not shown at all, so the same line is said over the page once.
  useEffect(() => {
    if (opened.xfaOnly && (isNative() || matchMedia('(max-width: 900px)').matches)) setToast(XFA_LINE);
  }, [opened.xfaOnly]);
  const [dialog, setDialog] = useState<{ role: ImageItem['role']; then?: (ink: SavedInk) => void; note?: string } | null>(null);
  const [pulseId, setPulseId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const panelButton = useRef<HTMLButtonElement>(null);
  /**
   * Puts the phone sheet away from its Close button, its dim layer or Escape. Focus left inside the sheet
   * would sit on controls that slid off screen, so it goes back to the button that opens the sheet.
   */
  const closePanel = useCallback(() => {
    setPanelOpen(false);
    const at = document.activeElement;
    if (!at || at === document.body || at.closest('.sidebar')) panelButton.current?.focus({ preventScroll: true });
  }, []);
  const [saving, setSaving] = useState(false);
  /** The check before export is showing, for this kind of output. */
  const [check, setCheck] = useState<'download' | 'print' | 'send' | null>(null);
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const live = useRef({ state, saved });
  live.current = { state, saved };

  // Step by step (src/ui/Guide.tsx). It opens by itself when a document opens on a touch screen with blanks of the
  // person's left to fill, unless it opened at a blank picked elsewhere.
  // 'auto' when it opened by itself (it rises once the page is drawn), 'tap' when opened from a button.
  const [guide, setGuide] = useState<false | 'auto' | 'tap'>(() =>
    !focus &&
    coarsePointer() &&
    openBlanks({ fields: opened.fields, items: initial?.items ?? [], skipped: initial?.skipped, isOthers: isOthersFor(opened.blocks, saved.profile) }).length > 0
      ? 'auto'
      : false,
  );
  const guideRef = useRef<GuideHandle>(null);
  /** The blank the guide is on and the answer being typed, for the page (src/ui/guideFocus.ts). */
  const [guideFocus] = useState(createGuideFocus);

  const widest = useMemo(() => Math.max(...doc.pages.map((p) => p.width)), [doc.pages]);
  // Before the first paint, so the pages never show at full size and then shrink to fit, and draw once at the right size.
  useLayoutEffect(() => {
    const el = scroller.current!;
    // The panels float over the pages, so the room for a page is the width inside the padding that clears them.
    const measure = () => {
      const style = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setFit(Math.min(1.25, Math.max(0.3, room / widest)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // Opening the page rail changes the padding, not the size of the pages area; the rail's own size changes.
    const rail = el.parentElement?.querySelector('.pagebar');
    if (rail) observer.observe(rail);
    return () => observer.disconnect();
  }, [widest]);
  const zoom = fit * factor;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // A zoom keeps the spot under its anchor (the middle of the view) where it was, rather than leaving the
  // scroll offset as it was, which showed another page once the pages above grew or shrank.
  const lastScroll = useRef({ top: 0, left: 0 });
  const shown = useRef({ zoom, pages: doc.pages });
  /** Set by a pinch: the point between the fingers, inside the scroller's box, to zoom about instead of the middle. */
  const pinchAt = useRef<{ x: number; y: number } | null>(null);
  const factorNow = useRef(factor);
  factorNow.current = factor;
  useEffect(() => {
    const el = scroller.current!;
    const note = () => (lastScroll.current = { top: el.scrollTop, left: el.scrollLeft });
    el.addEventListener('scroll', note, { passive: true });
    return () => el.removeEventListener('scroll', note);
  }, []);

  // Two fingers on the document zoom it, as in any viewer on a phone or tablet. The pages turn the
  // browser's own pinch off (touch-action in app.css), which would scale the whole app instead.
  useEffect(() => {
    const el = scroller.current!;
    let start: { spread: number; factor: number } | null = null;
    let frame = 0;
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1;
    const onStart = (e: TouchEvent) => {
      // A markup tool draws with the finger; two fingers there are not a zoom.
      if (e.touches.length === 2 && !isMarkupTool(live.current.state.tool)) start = { spread: spread(e.touches), factor: factorNow.current };
    };
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      const t = e.touches;
      const next = Math.min(3, Math.max(0.5, (start.factor * spread(t)) / start.spread));
      const box = el.getBoundingClientRect();
      const at = { x: (t[0].clientX + t[1].clientX) / 2 - box.left, y: (t[0].clientY + t[1].clientY) / 2 - box.top };
      cancelAnimationFrame(frame);
      // One zoom per frame: every move would lay out every page again.
      frame = requestAnimationFrame(() => {
        if (Math.abs(next - factorNow.current) < 0.005) return;
        pinchAt.current = at;
        lastScroll.current = { top: el.scrollTop, left: el.scrollLeft };
        setFactor(next);
      });
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) start = null;
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, []);
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = { zoom, pages: doc.pages };
    const el = scroller.current;
    const from = lastScroll.current;
    const pinched = pinchAt.current;
    pinchAt.current = null;
    // A page edit lays out other pages (it scrolls to the edited one itself); at the very top there is nothing to keep, unless a pinch says where.
    if (!el || was.zoom === zoom || was.pages !== doc.pages || (!pinched && from.top === 0 && from.left === 0)) return;
    const style = getComputedStyle(el);
    const padLeft = parseFloat(style.paddingLeft);
    const padRight = parseFloat(style.paddingRight);
    const gap = parseFloat(style.rowGap) || 0;
    const ax = pinched ? pinched.x : (padLeft + el.clientWidth - padRight) / 2;
    const ay = pinched ? pinched.y : el.clientHeight / 2;
    const x = from.left + ax;
    const y = from.top + ay;
    const box = el.getBoundingClientRect();
    const sheets = el.querySelectorAll<HTMLElement>('[data-page]');
    const scale = zoom / was.zoom;
    // Padding and gaps keep their size; only the pages scale. So a page's old top is its new top less what the pages above it grew.
    let grown = 0;
    for (let i = 0; i < sheets.length; i++) {
      const page = doc.pages[i];
      if (!page) break;
      const oldH = page.height * was.zoom;
      const newH = page.height * zoom;
      const r = sheets[i].getBoundingClientRect();
      const top = el.scrollTop + r.top - box.top;
      const oldTop = top - grown;
      if (y >= oldTop + oldH + gap && i < sheets.length - 1) {
        grown += newH - oldH;
        continue;
      }
      const dy = y - oldTop;
      const ny = top + (dy <= oldH ? Math.max(0, dy) * scale : newH + dy - oldH);
      const left = el.scrollLeft + r.left - box.left;
      const room = el.clientWidth - padLeft - padRight;
      const oldLeft = padLeft + Math.max(0, (room - page.width * was.zoom) / 2);
      const dx = x - oldLeft;
      const nx = left + (dx < 0 ? dx : dx <= page.width * was.zoom ? dx * scale : page.width * zoom + dx - page.width * was.zoom);
      el.scrollTo({ left: nx - ax, top: ny - ay });
      lastScroll.current = { top: el.scrollTop, left: el.scrollLeft };
      break;
    }
  }, [zoom, doc.pages]);
  // On a phone, the page zooms in while typing so the answer shows at about 16px, and back out after (src/ui/useTypingZoom.ts).
  useTypingZoom({
    scroller,
    editingId: state.editingId,
    fontSizeOf: (id) => {
      const it = live.current.state.present.items.find((i) => i.id === id);
      return it?.type === 'text' ? it.fontSize : undefined;
    },
    zoom,
    fit,
    factor: factorNow,
    setFactor,
    lastScroll,
    off: !!guide,
  });
  // While Step by step is open the page stays in view above it, zoomed to read, each step's blank brought into view (src/ui/useGuideStage.ts).
  const { release: releaseGuide } = useGuideStage({
    scroller,
    open: !!guide,
    focus: guideFocus,
    stage: () => guideRef.current?.stage() ?? null,
    fields: doc.fields,
    pages: doc.pages,
    proxy: doc.proxy,
    zoom,
    fit,
    factor: factorNow,
    setFactor,
    lastScroll,
  });

  // A notice stays 5 seconds, a long one (the XFA line) long enough to read through.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), Math.max(5000, toast.length * 70));
    return () => clearTimeout(timer);
  }, [toast]);

  // Every change is saved to the document library shortly after it happens, and at once on close or when
  // the page is hidden. Undoing back to what is stored cancels a waiting save instead of writing it.
  const [saveState, setSaveState] = useState<SaveState>('saved');
  // Read straight after a flush, before the state above has rendered.
  const saveNow = useRef<SaveState>('saved');
  // Page edits replace the file, so a save always writes the file currently open, not the one opened first, and
  // records how its pages are shown (Content.turns), whatever an edit kept of that, and the places of the blanks
  // it was filled on (src/state/places.ts).
  const bytes = useRef(doc.bytes);
  bytes.current = doc.bytes;
  const pagesNow = useRef(doc.pages);
  pagesNow.current = doc.pages;
  const fieldsNow = useRef(doc.fields);
  fieldsNow.current = doc.fields;
  const [autosave] = useState(() =>
    createAutosave({
      saved: state.present,
      write: (c) => saveContent(doc.id, withPlaces(withTurns(c, pagesNow.current), fieldsNow.current), bytes.current),
      delay: 400,
      onState: (s) => setSaveState((saveNow.current = s)),
    }),
  );
  const flush = useCallback(() => autosave.flush(), [autosave]);
  // An empty text box only exists while it is being typed into; it is never stored.
  const storable = useMemo(() => {
    const c = state.present;
    return c.items.some((it) => it.type === 'text' && !it.text.trim()) ? { ...c, items: c.items.filter((it) => it.type !== 'text' || it.text.trim()) } : c;
  }, [state.present]);
  useEffect(() => autosave.change(storable), [autosave, storable]);
  // A send keeps the content for the signed copy it brings back, so it records how the pages are shown too.
  const sendable = useMemo(() => withTurns(storable, doc.pages), [storable, doc.pages]);
  useEffect(() => {
    const now = () => void autosave.flush();
    const onVisibility = () => document.visibilityState === 'hidden' && now();
    window.addEventListener('pagehide', now);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', now);
      document.removeEventListener('visibilitychange', onVisibility);
      now();
    };
  }, [autosave]);
  // The document saved in another window comes in here too (src/ui/useOtherWindow.ts).
  useOtherWindow({
    doc,
    setDoc,
    present: state.present,
    editingId: state.editingId,
    dispatch,
    flush: async () => {
      await autosave.flush();
      return saveNow.current !== 'error';
    },
    notify: setToast,
  });
  const close = useCallback(async () => {
    await autosave.flush();
    // The write failed and is still queued (src/state/autosave.ts): stay open rather than leave the last
    // changes behind. Closing again tries the write again.
    if (saveNow.current === 'error') return setToast('Not saved. Try again, or Download.');
    onClose();
  }, [autosave, onClose]);

  const pageWidth = useCallback((page: number) => doc.pages[page]?.width ?? Infinity, [doc.pages]);
  /** Answers on one printed line or grid row take one size (src/ui/fit.ts); run whenever answers are laid out. */
  /** The wording answers take beyond their own blank: the document's date style and page widths (src/ui/fill.ts). */
  const wording = useCallback((items: readonly Item[]) => formatContext(items, doc.fields, pageWidth), [doc.fields, pageWidth]);
  const even = useCallback((items: Item[]) => evenLines(items, doc.fields, pageWidth, wording(items)), [doc.fields, pageWidth, wording]);

  const addItems = useCallback(
    (items: Item[], select?: string | null, editing?: string | null) =>
      dispatch({
        type: 'edit',
        select,
        editing,
        // A box opened for typing and the typing that follows are one undo step.
        coalesce: editing ? `text:${editing}` : undefined,
        update: (c) => ({ ...c, items: even([...c.items, ...withInk(items, live.current.saved.inkColor)]) }),
      }),
    [dispatch, even],
  );

  const requestInk = useCallback((role: ImageItem['role'], then?: (ink: SavedInk) => void) => setDialog({ role, then }), []);

  const pages = usePages({ doc, setDoc, live, dispatch, scroller, flush, notify: setToast, requestInk, modal: !!dialog });
  const [pagesOpen, setPagesOpen] = useState(pagesOpenPref);
  const togglePages = useCallback(() => {
    setPagesOpen((was) => {
      try {
        localStorage.setItem(PAGES_KEY, was ? 'closed' : 'open');
      } catch {
        // Not remembered; the rail still opens.
      }
      return !was;
    });
  }, []);

  /** Unfilled blanks that repeat `field` on other pages (a running header, for example); none already written on. */
  const repeatsOf = useCallback(
    (field: Field) => {
      const taken = new Set(live.current.state.present.items.map((it) => it.fieldId));
      return field.repeatKey ? doc.fields.filter((f) => f.repeatKey === field.repeatKey && f.kind === field.kind && f.id !== field.id && !taken.has(f.id) && !f.filled) : [];
    },
    [doc.fields],
  );

  /** The answer laid out for each blank, and how many of them it is too long for (written, flagged). */
  const laying = useCallback(
    (fields: Field[], text: string, ctx: FormatContext) => laidTexts(fields, text, ctx, (page) => doc.pages[page]?.width ?? Infinity),
    [doc.pages],
  );

  const fillField = useCallback(
    (field: Field) => {
      const { state: s, saved: sv } = live.current;
      const existing = s.present.items.find((it) => it.fieldId === field.id);
      if (field.kind === 'check') {
        if (existing) return dispatch({ type: 'edit', update: (c) => ({ ...c, items: c.items.filter((it) => it.id !== existing.id) }) });
        return addItems([checkForField(field)]);
      }
      if (existing) return dispatch({ type: 'select', id: existing.id });
      const others = ownerOf(field, doc.blocks, sv.profile) === 'other';
      if (field.kind === 'signature' || field.kind === 'initials') {
        const role = field.kind;
        const place = (ink: SavedInk) => {
          const item = inkForField(field, ink, role);
          addItems([item, ...repeatsOf(field).map((f) => inkForField(f, ink, role))], item.id);
        };
        if (sv[role]) {
          if (others) setToast('Other party’s line');
          return place(sv[role]!);
        }
        // A toast would sit under the dialog's scrim, unread: the dialog says it instead.
        return setDialog({ role, then: place, note: others ? 'Other party’s line' : undefined });
      }
      if (others) setToast('Other party’s line');
      const text = blankValueFor(field, sv.profile, new Date(), { answers: sv.answers, fields: doc.fields });
      const ctx = wording(s.present.items);
      const parts = text ? textsForField(field, text, ctx) : [textForField(field, text)];
      const item = parts[parts.length - 1];
      // Too long even at the smallest size: opened for typing, marked, rather than written over the words after it.
      if (parts.some((p) => spills(field, p, doc.pages[field.page]?.width ?? Infinity))) {
        addItems(parts, item.id, item.id);
        return setToast('Too long to fit. Shorten it.');
      }
      const copies = text ? laying(repeatsOf(field), text, ctx) : { items: [], long: 0 };
      addItems([...parts, ...copies.items], item.id, text ? null : item.id);
      if (copies.items.length) setToast(filledNote(copies, 1));
    },
    [addItems, dispatch, doc.blocks, doc.fields, doc.pages, laying, repeatsOf, wording],
  );

  /**
   * Settles a text item once editing ends: drops it when empty, lays a value out to its blank
   * (phone area codes, date style), learns it into the profile when the blank is the signer's,
   * and copies it to the blanks that repeat it. `before` is the text when editing began; an
   * untouched item is left alone. Runs exactly once per edit, from the effect below. `quiet` leaves
   * saying an answer is too long to the caller (Step by step says it on the step).
   */
  const commitText = useCallback(
    (id: string, before?: string, quiet = false) => {
      const { state: s, saved: sv } = live.current;
      const item = s.present.items.find((it) => it.id === id);
      if (!item || item.type !== 'text') return;
      if (!item.text.trim()) {
        dispatch({ type: 'discard', id });
        return;
      }
      if (before !== undefined && item.text === before) return;
      const field = doc.fields.find((f) => f.id === item.fieldId);
      if (!field) {
        // Loose text typed near the edge is pulled back onto the page, so none of it is cut off in the PDF.
        const page = doc.pages[item.page];
        const [dx, dy] = page ? shiftInside(itemFrame(item), page) : [0, 0];
        if (dx || dy) dispatch({ type: 'edit', update: (c) => ({ ...c, items: c.items.map((it) => (it.id === id ? { ...it, x: it.x + dx, y: it.y + dy } : it)) }) });
        return;
      }
      // Text broken over several lines is the person's own layout: it is not reformatted or learned.
      if (item.text.includes('\n')) return;
      const text = item.text.trim();
      // A typed answer snaps into the blank's printed template (phone brackets, date slashes, comb boxes).
      // Still where the blank put it: lay it out again. Moved by hand: only the wording changes.
      const ctx = wording(s.present.items);
      const next = relaidText(field, item, ctx);
      if (next) dispatch({ type: 'edit', update: (c) => ({ ...c, items: even(c.items.flatMap((it) => (it.id === id ? next : [it]))) }) });
      const laid = (next ?? [item]).filter((it): it is TextItem => it.type === 'text');
      const long = item.placed !== 'user' && laid.some((it) => spills(field, it, doc.pages[field.page]?.width ?? Infinity));
      if (long && !quiet) setToast('Too long to fit. Shorten it.');
      // Only the signer's own answers describe the signer: the other party's are never learned, nor one a
      // saved detail does not answer (a landlord's phone, a previous address).
      const key = learnsFrom(field, doc.blocks, sv.profile);
      if (key) {
        const profile = { ...sv.profile, [key]: text };
        updateSaved({ profile });
        // A screen of Step by step settles several answers at once: the next learns on top of this one.
        live.current = { ...live.current, saved: { ...live.current.saved, profile } };
      }
      const taken = new Set(s.present.items.map((it) => it.fieldId));
      const copies = laying(spreadTo(field, { fields: doc.fields, blocks: doc.blocks, profile: sv.profile, taken }), text, ctx);
      if (!copies.items.length) return;
      addItems(copies.items);
      if (!long) setToast(filledNote(copies, 0, ' more'));
    },
    [addItems, dispatch, doc.blocks, doc.fields, doc.pages, even, laying, updateSaved, wording],
  );

  // However an edit ends (Enter, a click on the page or on another item, a tool, undo), it is settled once.
  const editStart = useRef<{ id: string; text: string } | null>(null);
  useEffect(() => {
    const was = editStart.current;
    if (was && was.id !== state.editingId) commitText(was.id, was.text);
    const item = state.editingId ? live.current.state.present.items.find((it) => it.id === state.editingId) : undefined;
    editStart.current = item?.type === 'text' ? { id: item.id, text: item.text } : null;
  }, [state.editingId, commitText]);

  const placeAt = useCallback(
    (page: number, x: number, y: number) => {
      const { state: s, saved: sv } = live.current;
      if (!s.tool) return;
      const placed = itemForTool(s.tool, page, x, y, sv.profile, sv);
      const info = doc.pages[page];
      if (!placed || !info) return;
      const frame = itemFrame(placed);
      // Centred on the click, but never hanging off the page.
      const item = clampToPage(placed, frame.w, frame.h, info.width, info.height);
      // Selecting the new item also puts the tool down.
      addItems([item], item.id, s.tool === 'text' ? item.id : null);
    },
    [addItems, doc.pages],
  );

  const typeAt = useCallback(
    (page: number, x: number, y: number) => {
      const { saved: sv } = live.current;
      const placed = itemForTool('text', page, x, y, sv.profile, sv);
      const info = doc.pages[page];
      if (!placed || !info) return;
      const frame = itemFrame(placed);
      const item = clampToPage(placed, frame.w, frame.h, info.width, info.height);
      addItems([item], item.id, item.id);
    },
    [addItems, doc.pages],
  );

  const typeInto = useCallback(
    (field: Field, text: string) => {
      const { state: s, saved: sv } = live.current;
      if (s.present.items.some((it) => it.fieldId === field.id)) return;
      if (ownerOf(field, doc.blocks, sv.profile) === 'other') setToast('Other party’s line');
      const item = textForField(field, text);
      addItems([item], item.id, item.id);
    },
    [addItems, doc.blocks],
  );

  /**
   * Opens the person's next empty blank after `from` for typing (the one before with `back`), or focuses the
   * PDF's own text field when one comes first. Next on a phone: it runs in the same tap as the press, so the
   * keyboard stays up, where focus moved to a blank's button would put it away.
   */
  const openNext = useCallback(
    (from: Spot, back: boolean) => {
      const { state: s, saved: sv } = live.current;
      const skipped = new Set(s.present.skipped);
      const blanks = doc.fields.filter((f) => typedKind(f.kind) && !f.filled && !skipped.has(f.id) && ownerOf(f, doc.blocks, sv.profile) !== 'other');
      const spots = [
        ...blanks.map((f) => ({ id: `slot-${f.id}`, page: f.page, rect: f.rect })),
        ...doc.widgets.filter((w) => w.type === 'text' && !w.readOnly).map((w) => ({ id: `widget-${w.id}`, page: w.page, rect: w.rect })),
      ];
      const order = spotsFrom(spots, from, back);
      const stop = order.findIndex((spot) => spot.id.startsWith('widget-'));
      const ahead = (stop < 0 ? order : order.slice(0, stop)).flatMap((spot) => blanks.filter((f) => `slot-${f.id}` === spot.id));
      if (!ahead.length) {
        if (stop >= 0) document.getElementById(order[stop].id)?.focus();
        return;
      }
      const itemId = newId();
      dispatch({
        type: 'edit',
        select: itemId,
        editing: itemId,
        coalesce: `text:${itemId}`,
        // Picked once the answer just finished is settled, so a blank it was copied into is passed over.
        update: (c) => {
          const taken = new Set(c.items.map((it) => it.fieldId));
          const field = ahead.find((f) => !taken.has(f.id));
          if (!field) return c;
          return { ...c, items: even([...c.items, ...withInk([{ ...textForField(field, ''), id: itemId }], live.current.saved.inkColor)]) };
        },
      });
    },
    [dispatch, doc.blocks, doc.fields, doc.widgets, even],
  );

  const tabFrom = useCallback(
    (id: string, back: boolean, open = false) => {
      const item = live.current.state.present.items.find((it) => it.id === id);
      if (!item) return;
      const field = item.fieldId ? doc.fields.find((f) => f.id === item.fieldId) : undefined;
      const from = { id: field ? `slot-${field.id}` : '', page: item.page, rect: field?.rect ?? itemFrame(item) };
      // Settled here rather than by the effect after the next render, so the blanks it is copied into are
      // already filled when focus moves on and a blank that is about to disappear never takes it.
      const was = editStart.current;
      editStart.current = null;
      dispatch({ type: 'finish', id });
      if (was?.id === id) commitText(id, was.text);
      if (open) return openNext(from, back);
      requestAnimationFrame(() => {
        const spots = [
          ...doc.fields.map((f) => ({ id: `slot-${f.id}`, page: f.page, rect: f.rect })),
          ...doc.widgets.map((w) => ({ id: `widget-${w.id}`, page: w.page, rect: w.rect })),
        ];
        for (const spot of spotsFrom(spots, from, back)) {
          const el = document.getElementById(spot.id) as HTMLButtonElement | HTMLInputElement | null;
          if (el && !el.disabled) return el.focus();
        }
      });
    },
    [commitText, dispatch, doc.fields, doc.widgets, openNext],
  );

  /**
   * Fills every blank the saved details answer. `ink` (the app's Sign) places only the person's signatures and
   * initials, and the dates on their lines, in one pass, asking for the initials too when they are missing.
   */
  const autofill = useCallback((only?: 'ink') => {
    const { state: s, saved: sv } = live.current;
    const today = new Date();
    const mine = (kind: Field['kind']) => doc.fields.some((f) => f.kind === kind && f.confidence === 'auto' && ownerOf(f, doc.blocks, sv.profile) === 'me');
    if (mine('signature') && !sv.signature) return requestInk('signature', () => setTimeout(() => autofill(only), 0));
    if (only && mine('initials') && !sv.initials) return requestInk('initials', () => setTimeout(() => autofill(only), 0));
    const inked = doc.fields.filter((f) => f.kind === 'signature' || f.kind === 'initials');
    const onInkLine = (f: Field) => inked.some((g) => g.page === f.page && Math.abs(g.baseline - f.baseline) <= 40);
    const planned = planAutofill({
      fields: doc.fields,
      blocks: doc.blocks,
      profile: sv.profile,
      today,
      filled: new Set(s.present.items.flatMap((it) => (it.fieldId ? [it.fieldId] : []))),
      hasSignature: !!sv.signature,
      hasInitials: !!sv.initials,
      answers: sv.answers,
    }).filter((a) => !only || a.type === 'image' || (a.field.kind === 'date' && onInkLine(a.field)));
    // A value too long for its blank even at the readable floor is written all the same, flagged and listed
    // in the check before export, where the person shortens it or keeps it inside its blank. It is measured
    // as it will be written (state code, formatted date, template pieces), not as stored.
    const ctx = wording(s.present.items);
    let tight = 0;
    const laid = planned.map((a): Item[] => {
      if (a.type !== 'text') return [inkForField(a.field, sv[a.role]!, a.role)];
      const { items: texts, long } = laying([a.field], a.text, ctx);
      tight += long;
      return texts;
    });
    const items = laid.flat();
    const formFill = only ? {} : planFormFill(doc.widgets, s.present.formValues, sv.profile, today);
    const count = items.length + Object.keys(formFill).length;
    if (count === 0 && only) {
      setToast('Nothing to sign');
      return;
    }
    if (count === 0) {
      const empty = Object.entries(sv.profile).every(([k, v]) => k === 'dateFormat' || !v);
      setToast(empty ? 'Add your details first' : 'Nothing to fill');

      if (empty) setPanelOpen(true);
      return;
    }
    dispatch({ type: 'edit', select: null, update: (c) => withFilled(c, even([...c.items, ...withInk(items, sv.inkColor)]), formFill) });
    setToast(`${only ? 'Signed' : 'Filled'} ${count}${tight ? ` · ${tight} too long` : ''}`);
  }, [dispatch, doc.blocks, doc.fields, doc.widgets, even, laying, requestInk, wording]);

  /** The person's blanks still empty, as the check before export lists them. */
  const blanksLeft = useCallback((): OpenBlank[] => {
    const { state: s, saved: sv } = live.current;
    return openBlanks({ fields: doc.fields, items: s.present.items, skipped: s.present.skipped, isOthers: isOthersFor(doc.blocks, sv.profile) });
  }, [doc.blocks, doc.fields]);

  /**
   * Scrolls a blank into view, makes it pulse and focuses it, so Enter or a tap fills it. A blank that
   * holds an answer (one too long for it, picked in the check before export) opens the answer for editing.
   */
  const goToBlank = useCallback(
    (target: Pick<OpenBlank, 'id' | 'page' | 'rect'>) => {
      if (live.current.state.tool) dispatch({ type: 'tool', tool: null });
      const answer = live.current.state.present.items.find((it) => it.fieldId === target.id && it.type === 'text');
      setPulseId(answer ? null : target.id);
      setPanelOpen(false);
      const el = scroller.current;
      const page = el?.querySelector<HTMLElement>(`[data-page="${target.page}"]`);
      if (el && page) el.scrollTo({ top: page.offsetTop + target.rect.y * zoomRef.current - el.clientHeight / 3, behavior: 'smooth' });
      if (answer) return dispatch({ type: 'select', id: answer.id, editing: true });
      requestAnimationFrame(() => document.getElementById(`slot-${target.id}`)?.focus({ preventScroll: true }));
    },
    [dispatch],
  );

  const nextBlank = useCallback(() => {
    const open = blanksLeft();
    if (!open.length) return;
    const at = open.findIndex((f) => f.id === pulseId);
    goToBlank(open[(at + 1) % open.length]);
  }, [blanksLeft, goToBlank, pulseId]);

  // Opened from the library's check before export: go to the blank that was picked once the pages are laid out.
  useEffect(() => {
    const field = focus && doc.fields.find((f) => f.id === focus);
    if (!field) return;
    const timer = setTimeout(() => goToBlank(field), 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const deliverNow = useCallback(
    async (mode: 'download' | 'print') => {
      const { state: s } = live.current;
      setSaving(true);
      try {
        await deliver(mode, { id: doc.id, bytes: doc.bytes, pages: doc.pages, content: s.present, name: doc.name, sealed: doc.sealed, password: doc.password, widgets: doc.widgets, fields: doc.fields });
      } catch (error) {
        setToast(error instanceof Error ? error.message : 'Couldn’t prepare the PDF.');
      } finally {
        setSaving(false);
      }
    },
    [doc.id, doc.bytes, doc.name, doc.pages, doc.sealed, doc.password, doc.widgets, doc.fields],
  );

  /** Answers too long for their blank: outlined on the page, listed in the check before export. */
  const longLeft = useCallback(() => longAnswers(doc.fields, live.current.state.present.items, pageWidth), [doc.fields, pageWidth]);

  /** Download, Print and Share: straight through when every blank is done and every answer fits, otherwise the check first. */
  const output = useCallback(
    async (mode: 'download' | 'print') => {
      if (blanksLeft().length || longLeft().length) setCheck(mode);
      else await deliverNow(mode);
    },
    [blanksLeft, longLeft, deliverNow],
  );
  /** Send: the blanks left are for the other party to fill, so only answers too long for their blank are checked first. */
  const send = useCallback(() => (longLeft().length ? setCheck('send') : setSending(true)), [longLeft]);
  const left = useMemo(
    () =>
      check && check !== 'send'
        ? openBlanks({ fields: doc.fields, items: state.present.items, skipped: state.present.skipped, isOthers: isOthersFor(doc.blocks, saved.profile) })
        : [],
    [check, doc.fields, doc.blocks, state.present, saved.profile],
  );
  const tooLong = useMemo(() => (check ? longAnswers(doc.fields, state.present.items, pageWidth) : []), [check, doc.fields, state.present.items, pageWidth]);
  const closeCheck = useCallback(() => setCheck(null), []);
  // The library tile says how many of the person's blanks are still empty (the count the panel shows), and how many
  // of the PDF's own fields are, so a blank form is never called signed (isSigned). Kept in the document's details
  // alone, as its preview is, so it adds no save of the content.
  const remaining = useMemo(
    () => openBlanks({ fields: doc.fields, items: state.present.items, skipped: state.present.skipped, isOthers: isOthersFor(doc.blocks, saved.profile) }).length,
    [doc.fields, doc.blocks, state.present.items, state.present.skipped, saved.profile],
  );
  const ownFields = useMemo(() => widgetCounts(doc.widgets, state.present.formValues), [doc.widgets, state.present.formValues]);
  useEffect(() => void setLeft(doc.id, remaining, ownFields).catch(() => undefined), [doc.id, remaining, ownFields]);

  const answer = useAnswer({ live, dispatch, even, commitText, pageWidth, context: wording, present: state.present });
  // Blanks it would ask for: those left, or else those skipped and still empty.
  const stepsLeft = useMemo(() => {
    const input = { fields: doc.fields, items: state.present.items, skipped: state.present.skipped, isOthers: isOthersFor(doc.blocks, saved.profile) };
    return guideSteps(input).length || skippedSteps(input).length;
  }, [doc.fields, doc.blocks, state.present.items, state.present.skipped, saved.profile]);
  /** Opens Step by step from a tap: shown at once and its box focused in the same tap, so a phone's keyboard comes up. */
  const openGuide = useCallback(() => {
    flushSync(() => {
      // Typing on the page ends (and is settled) first; the panel and any tool are put away.
      dispatch({ type: 'tool', tool: null });
      setPanelOpen(false);
      setGuide((g) => g || 'tap');
    });
    guideRef.current?.focus();
  }, [dispatch]);
  // A tool picked (the app's tool bar stays usable over the guide) puts the guide away: the page is worked on by hand.
  useEffect(() => {
    if (state.tool) setGuide(false);
  }, [state.tool]);

  const { undo, redo } = pages;
  // The app's Next opens the guide, and moves it on while it is open.
  const next = () => (guideRef.current ? guideRef.current.next() : stepsLeft ? openGuide() : nextBlank());
  useNativeWorkspace({ doc, state, dispatch, saved, toast, saving, autofill, output, close, next, setFactor, requestInk, undo, redo, pageBusy: pages.busy, guide: !!guide });
  useNativeActions({ send });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (dialog || check || sending || guide) return;
      const typing = target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
      // Escape puts the phone sheet away, as it closes the other dimmed sheets, also from a field inside it.
      // Wider windows show the panel beside the pages, where Escape keeps clearing the tool or selection.
      if (e.key === 'Escape' && panelOpen && !isNative() && matchMedia('(max-width: 900px)').matches && (!typing || target.closest('.sidebar'))) {
        e.preventDefault();
        closePanel();
        return;
      }
      if (typing) return;
      const { state: s } = live.current;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        (e.shiftKey ? redo : undo)();
      } else if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'y') {
        // Redo as Windows and Linux spell it; Cmd+Y is left to the browser on a Mac.
        e.preventDefault();
        redo();
      } else if (e.key === 'Escape') {
        dispatch(s.tool ? { type: 'tool', tool: null } : { type: 'select', id: null });
      } else if (s.selectedId && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        dispatch({ type: 'edit', select: null, update: (c) => ({ ...c, items: c.items.filter((it) => it.id !== s.selectedId) }) });
      } else if (s.selectedId && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        dispatch({
          type: 'edit',
          coalesce: `nudge:${s.selectedId}`,
          update: (c) => ({
            ...c,
            items: c.items.map((it) => {
              const page = doc.pages[it.page];
              if (it.id !== s.selectedId || !page) return it;
              return placedByHand(moveItem(it, dx, dy, itemFrame(it), page));
            }),
          }),
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, check, sending, guide, dispatch, undo, redo, doc.pages, panelOpen, closePanel]);

  const guiding = useMemo(() => ({ focus: guideFocus, go: (id: string) => guideRef.current?.goTo(id) }), [guideFocus]);
  const context: WorkspaceContext = { doc, state, dispatch, saved, updateSaved, zoom, pulseId, fillField, commitText, placeAt, typeAt, typeInto, tabFrom, requestInk, guide: guide ? guiding : null };

  return (
    <Ctx.Provider value={context}>
      <div className={`workspace${guide ? ' is-guiding' : ''}`}>

        <div className="stage">
          <PageStrip pages={pages} open={pagesOpen} onToggle={togglePages} />
          <div ref={scroller} className="pages">
            {doc.pages.map((p) => (
              <PageView key={p.index} page={p} />
            ))}
          </div>
          <SidebarScrim open={panelOpen} onClose={closePanel} />
          <Sidebar
            top={
              <div className="side-top">
                <div className="side-row">
                  <button className="side-home" aria-label="All documents" title="All documents" onClick={close}>
                    <Icon name="back" size={16} />
                    <JarvisMark size={28} />
                  </button>
                  <div className="side-file" title={doc.name}>
                    <strong>{displayName(doc.name)}</strong>
                    <span>{saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Not saved' : 'Saved'}</span>
                  </div>
                  <ThemeToggle />
                  {/* Phones only (app.css), where the panel is a sheet over the page. */}
                  <button className="icon-button side-close" aria-label="Close" onClick={closePanel}>
                    <Icon name="close" />
                  </button>
                </div>
                <div className="side-row">
                  <button className="icon-button" aria-label="Undo" title="Undo" disabled={!state.past.length || pages.busy} {...keepFocus} onClick={undo}>
                    <Icon name="undo" />
                  </button>
                  <button className="icon-button" aria-label="Redo" title="Redo" disabled={!state.future.length || pages.busy} {...keepFocus} onClick={redo}>
                    <Icon name="redo" />
                  </button>
                  <div className="zoom">
                    <button className="icon-button" aria-label="Zoom out" disabled={factor <= 0.5} onClick={() => setFactor((f) => Math.max(0.5, f - 0.25))}>
                      <Icon name="minus" />
                    </button>
                    <button className="zoom-value" onClick={() => setFactor(1)} title="Fit width">
                      {Math.round(zoom * 100)}%
                    </button>
                    <button className="icon-button" aria-label="Zoom in" disabled={factor >= 3} onClick={() => setFactor((f) => Math.min(3, f + 0.25))}>
                      <Icon name="plus" />
                    </button>
                  </div>
                </div>
                <div className="side-actions">
                  <button className="button button-ink" disabled={saving} onClick={() => output('download')}>
                    <Icon name="download" size={18} />
                    {saving ? 'Preparing…' : 'Download'}
                  </button>
                  <button className="button button-quiet" disabled={saving} onClick={() => output('print')}>
                    <Icon name="print" size={18} />
                    Print
                  </button>
                  <button className="button button-quiet side-send" aria-label="Send for signature" title="Send for signature" disabled={saving} onClick={send}>
                    <Icon name="send" size={18} />
                    Send
                  </button>
                </div>
                <RecordToggle sealed={doc.sealed} />
              </div>
            }
            open={panelOpen}
            onClose={() => setPanelOpen(false)}
            onAutofill={() => autofill()}
            onInitialAll={pages.initialAll}
            onNext={nextBlank}
            onGuide={stepsLeft ? openGuide : undefined}
            onForget={() => {
              clearSaved();
              updateSaved({ profile: EMPTY_PROFILE, signature: null, initials: null, answers: undefined });
              setToast('Details cleared');
            }}
          />
        </div>

        <div className="fab">
          {stepsLeft > 0 && (
            <button className="button button-quiet fab-guide" onClick={openGuide}>
              <Icon name="steps" size={18} />
              Step by step
            </button>
          )}
          <button ref={panelButton} className="button button-quiet" aria-label="Details and tools" onClick={() => setPanelOpen((o) => !o)}>
            <Icon name="panel" size={18} />
          </button>
          <button className="button button-ink" aria-label="Download" disabled={saving} onClick={() => output('download')}>
            <Icon name="download" size={18} />
          </button>
        </div>
        {/* In the app, whose own controls replace the round buttons and the panel. */}
        {stepsLeft > 0 && !guide && (
          <button className="guide-launch" onClick={openGuide}>
            <Icon name="steps" size={18} />
            Step by step
          </button>
        )}
        {state.tool && (
          <div className="hint" role="status">
            {toolHint(state.tool)}
            <button className="link" onClick={() => dispatch({ type: 'tool', tool: null })}>
              {state.tool === 'pen' ? 'Done' : 'Cancel'}
            </button>
          </div>
        )}
        {toast && !state.tool && (
          <div className={toast.length > ROW_CHARS ? 'toast is-long' : 'toast'} role="status">
            {toast}
          </div>
        )}
        {guide && (
          <Guide
            ref={guideRef}
            auto={guide === 'auto'}
            answer={answer}
            focus={guideFocus}
            onLeave={releaseGuide}
            onClose={() => setGuide(false)}
            onDownload={() => void output('download')}
            notify={setToast}
          />
        )}
        {check && (
          <BlankCheck
            blanks={left}
            long={tooLong}
            mode={check}
            onGo={(b) => {
              setCheck(null);
              goToBlank(b);
            }}
            onSkip={(b) => dispatch({ type: 'edit', update: (c) => ({ ...c, skipped: [...(c.skipped ?? []), b.id] }) })}
            onFill={closeCheck}
            onProceed={() => {
              setCheck(null);
              if (check === 'send') setSending(true);
              else void deliverNow(check);
            }}
          />
        )}
        {sending && (
          <Suspense fallback={null}>
            <SendDialog doc={doc} content={sendable} profile={saved.profile} onClose={() => setSending(false)} />
          </Suspense>
        )}
        {dialog && (
          <SignatureDialog
            role={dialog.role}
            fullName={saved.profile.fullName}
            note={dialog.note}
            onClose={() => setDialog(null)}
            onSave={(ink) => {
              updateSaved({ [dialog.role]: ink });
              live.current = { ...live.current, saved: { ...live.current.saved, [dialog.role]: ink } };
              const then = dialog.then;
              setDialog(null);
              then?.(ink);
            }}
          />
        )}
      </div>
    </Ctx.Provider>
  );
}
