/**
 * Step by step: one blank at a time, big, on a sheet over the document, so a form is filled on a phone
 * without aiming at blanks a millimetre tall. Each step shows a sharp close-up of the page round the
 * blank (rendered for it, not the small page enlarged), the blank's name, and one large box with the
 * keyboard for that kind of answer; a checkbox is answered with Check or Leave empty, a signature or
 * initials with Sign. Which blanks and in what order is src/ui/guide.ts.
 *
 * Answers go through the editor as typing on the page does (useAnswer below), so undo, autosave, the
 * printed templates, learning into the details, copying to repeating blanks and the too-long flag all
 * behave the same. One text box stays mounted from step to step and takes focus inside the tap that
 * moves on, so a phone's keyboard stays up between steps; the step buttons never take focus from it.
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type Ref, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { RenderTask } from 'pdfjs-dist';
import { isOthersFor } from '../engine/autofill';
import { filledIds } from '../engine/blanks';
import type { Field, ImageItem, Item, Rect } from '../engine/types';
import { pdfjs } from '../pdf/pdfjs';
import { newId, type Content, type EditorAction, type EditorState } from '../state/editor';
import type { Saved } from '../state/storage';
import { useWorkspace } from './context';
import { textForField, textsForField } from './fill';
import { isLong, spills } from './fit';
import { datePatternOf } from './format';
import { answerOn, cropRegion, guideSpot, guideSteps, isTyped, keyboardFor, prefill, skippedSteps, stepLabel } from './guide';
import { Icon } from './Icons';
import { withInk } from './inkColor';
import { useDialogFocus } from './useDialogFocus';
import '../styles/guide.css';

interface AnswerDeps {
  live: MutableRefObject<{ state: EditorState; saved: Saved }>;
  dispatch: Dispatch<EditorAction>;
  /** Evens out the answers on one printed line (evenLines, src/ui/fit.ts), as every write from the page does. */
  even: (items: Item[]) => Item[];
  /** Settles a text item once its editing ends (Workspace's commitText); `quiet` leaves "too long" to the caller. */
  commitText: (id: string, before?: string, quiet?: boolean) => void;
  pageWidth: (page: number) => number;
  /** The document's content now: an answer is settled once a render shows it. */
  present: Content;
}

/**
 * Writes Step by step's answers as typing them on the page does. The answer goes onto its blank as a
 * typed run (a new text item, or the text of the answer already there changed), and once that has
 * rendered commitText settles it exactly as an edit is settled when typing ends: laid into the printed
 * template (phone brackets, date slashes and the document's date style, comb boxes), learned into the
 * details, copied to the blanks that repeat it. It runs after the render because commitText reads the
 * document as it then is. An answer emptied out is removed, as an emptied text box is. Returns true when
 * the answer is too long for its blank, measured as it will be laid out; it is written all the same and
 * flagged, as on the page, and the guide says so on the step.
 */
export function useAnswer({ live, dispatch, even, commitText, pageWidth, present }: AnswerDeps): (field: Field, text: string) => boolean {
  const settle = useRef<{ id: string; before: string }[]>([]);
  useEffect(() => {
    if (!settle.current.length) return;
    const list = settle.current;
    settle.current = [];
    for (const s of list) commitText(s.id, s.before, true);
  }, [present, commitText]);

  return useCallback(
    (field: Field, raw: string) => {
      const { state: s, saved } = live.current;
      // One line, as on the page, where a tab becomes a space.
      const text = raw.replace(/[\r\n\t]+/g, ' ');
      const existing = answerOn(field, s.present.items);
      if (!text.trim()) {
        if (existing) dispatch({ type: 'edit', update: (c) => ({ ...c, items: c.items.filter((it) => it.id !== existing.id) }) });
        return false;
      }
      if (existing?.text === text) return false;
      const id = existing?.id ?? newId();
      const typed = existing ? { ...existing, text } : withInk([{ ...textForField(field, ''), id, text }], saved.inkColor)[0];
      settle.current.push({ id, before: existing?.text ?? '' });
      dispatch({
        type: 'edit',
        update: (c) => {
          const items = existing ? c.items.map((it) => (it.id === id ? typed : it)) : even([...c.items, typed]);
          // Answered after all: no longer one the person chose to leave empty.
          const skipped = c.skipped?.includes(field.id) ? c.skipped.filter((sid) => sid !== field.id) : c.skipped;
          return { ...c, items, ...(skipped !== c.skipped && { skipped }) };
        },
      });
      const ctx = { datePattern: datePatternOf([...s.present.items, typed]) };
      return existing?.placed !== 'user' && textsForField(field, text.trim(), ctx).some((p) => spills(field, p, pageWidth(field.page)));
    },
    [live, dispatch, even, pageWidth],
  );
}

/** What Workspace and the app can do with an open guide. */
export interface GuideHandle {
  /** Next, as the button: the native app's Next lands here. */
  next: () => void;
  /** Focuses the step's box (or its button), inside the tap that opened the guide, so the keyboard comes up at once. */
  focus: () => void;
}

/** A close-up's canvas holds at most this many pixels; past it phones run short of canvas memory. */
const MAX_CROP_PIXELS = 4_000_000;

/** Frees a canvas at once: iOS counts canvas memory until collection, and a zero-size canvas gives it back now. */
function discard(canvas: HTMLCanvasElement): void {
  canvas.width = canvas.height = 0;
  canvas.remove();
}

/**
 * The page round a blank, rendered by pdf.js for this box at the screen's pixel ratio, with the blank
 * outlined. The close-up shown stays up while the next one draws, so moving on never flashes empty.
 */
function Crop({ field }: { field: Field }) {
  const { doc } = useWorkspace();
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [shown, setShown] = useState<{ id: string; rect: Rect; region: Rect; scale: number } | null>(null);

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

  useEffect(() => {
    const page = doc.pages[field.page];
    if (!size || !page || size.w < 8 || size.h < 8) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    let next: HTMLCanvasElement | null = null;
    // Steps and keyboard resizes come in bursts; only the last one is drawn.
    const timer = setTimeout(async () => {
      const { region, scale } = cropRegion(field, page, size);
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      const px = Math.min(scale * ratio, Math.sqrt(MAX_CROP_PIXELS / (region.w * region.h)));
      const proxy = await doc.proxy.getPage(field.page + 1);
      if (cancelled) return;
      next = document.createElement('canvas');
      next.width = Math.max(1, Math.round(region.w * px));
      next.height = Math.max(1, Math.round(region.h * px));
      // Only the region is drawn: the shift moves it to the canvas's corner after the page's own transform.
      task = proxy.render({ canvas: next, viewport: proxy.getViewport({ scale: px }), transform: [1, 0, 0, 1, -region.x * px, -region.y * px], annotationMode: pdfjs.AnnotationMode.ENABLE });
      try {
        await task.promise;
        if (cancelled || !host.current) return;
        host.current.replaceChildren(next);
        if (canvas.current) discard(canvas.current);
        canvas.current = next;
        next = null;
        setShown({ id: field.id, rect: field.rect, region, scale });
      } catch {
        // Cancelled by the next step or size; that one draws instead.
      }
    }, 30);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
      if (next) discard(next);
    };
  }, [doc.pages, doc.proxy, field, size]);

  useEffect(
    () => () => {
      if (canvas.current) discard(canvas.current);
    },
    [],
  );

  const k = shown?.scale ?? 1;
  // The last step's close-up, while this one draws: dimmed and unmarked, so it is never taken for this blank.
  const stale = !!shown && shown.id !== field.id;
  return (
    <div ref={box} className="guide-crop" aria-hidden="true">
      <div className={`guide-shot${stale ? ' is-stale' : ''}`} style={shown ? { width: shown.region.w * k, height: shown.region.h * k } : undefined}>
        <div ref={host} className="guide-canvas" />
        {shown && !stale && (
          <span
            className="guide-mark"
            style={{ left: (shown.rect.x - shown.region.x) * k - 3, top: (shown.rect.y - shown.region.y) * k - 2, width: shown.rect.w * k + 6, height: shown.rect.h * k + 4 }}
          />
        )}
      </div>
    </div>
  );
}

/** The guide's box sits in what is visible: above a phone's keyboard, which only shrinks the visual viewport. */
function useVisibleArea(root: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const vv = window.visualViewport;
    let width = 0;
    let tallest = 0;
    const apply = () => {
      const top = vv ? vv.offsetTop : 0;
      const height = vv ? vv.height : window.innerHeight;
      const w = Math.round(vv ? vv.width : window.innerWidth);
      if (w !== width) {
        width = w;
        tallest = 0;
      }
      tallest = Math.max(tallest, height);
      el.style.setProperty('--guide-top', `${top}px`);
      el.style.setProperty('--guide-height', `${height}px`);
      // The same test the typing zoom uses (src/ui/readable.ts): much shorter than it has been means the keyboard is up.
      el.classList.toggle('is-keyboard', height < tallest - 120);
    };
    apply();
    vv?.addEventListener('resize', apply);
    vv?.addEventListener('scroll', apply);
    window.addEventListener('resize', apply);
    return () => {
      vv?.removeEventListener('resize', apply);
      vv?.removeEventListener('scroll', apply);
      window.removeEventListener('resize', apply);
    };
  }, [root]);
}

/** Stops a button from taking focus, so the box being typed into keeps it (and a phone keeps its keyboard up) through the press. */
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

interface Props {
  ref?: Ref<GuideHandle>;
  /** Writes a typed answer (useAnswer); true when it is too long for its blank. */
  answer: (field: Field, text: string) => boolean;
  onClose: () => void;
  onDownload: () => void;
}

/** A pass through the blanks: those answered or skipped in it, in order, the step shown, and for Go through skipped the blanks it covers. */
interface Pass {
  done: string[];
  at: number;
  only: string[] | null;
}

export function Guide({ ref, answer, onClose, onDownload }: Props) {
  const { doc, state, dispatch, saved, fillField, requestInk } = useWorkspace();
  const items = state.present.items;
  // Opened with nothing left but blanks skipped before: it goes through those.
  const [pass, setPass] = useState<Pass>(() => {
    const input = { fields: doc.fields, items, skipped: state.present.skipped, isOthers: isOthersFor(doc.blocks, saved.profile) };
    return { done: [], at: 0, only: guideSteps(input).length ? null : skippedSteps(input).map((f) => f.id) };
  });
  /** Blanks skipped since the guide opened and still empty: the finish counts them and Go through skipped takes them. */
  const [skips, setSkips] = useState<string[]>([]);
  /** What the person typed in the box, for the step it was typed on. */
  const [draft, setDraft] = useState<{ id: string; value: string } | null>(null);
  /** An answer said to be too long: Next with it unchanged goes on, keeping it (flagged, as on the page). */
  const [warned, setWarned] = useState<{ id: string; value: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  useDialogFocus(sheet);
  useVisibleArea(root);

  const isOthers = useMemo(() => isOthersFor(doc.blocks, saved.profile), [doc.blocks, saved.profile]);
  const byId = useMemo(() => new Map(doc.fields.map((f) => [f.id, f])), [doc.fields]);
  const only = useMemo(() => (pass.only ? new Set(pass.only) : undefined), [pass.only]);
  const steps = useMemo(
    () => guideSteps({ fields: doc.fields, items, skipped: state.present.skipped, isOthers, only }),
    [doc.fields, items, state.present.skipped, isOthers, only],
  );
  // A page edit can renumber blanks; ones no longer in the document drop out of the pass.
  const done = useMemo(() => pass.done.filter((id) => byId.has(id)), [pass.done, byId]);
  const ahead = useMemo(() => {
    const seen = new Set(done);
    return steps.filter((f) => !seen.has(f.id)).map((f) => f.id);
  }, [steps, done]);
  const spot = guideSpot(ahead, done, pass.at);
  const field = spot.id ? (byId.get(spot.id) ?? null) : null;
  const typed = !!field && isTyped(field.kind);
  const existing = field ? items.find((it) => it.fieldId === field.id) : undefined;
  const value = field && typed ? (draft?.id === field.id ? draft.value : prefill(field, items, saved.profile, new Date(), { datePattern: datePatternOf(items) })) : '';
  const pageWidth = field ? (doc.pages[field.page]?.width ?? Infinity) : Infinity;
  const long = !!field && typed && (warned?.id === field.id ? warned.value === value : existing?.type === 'text' && existing.text === value && isLong(existing, field, pageWidth));
  const keyboard = field && typed ? keyboardFor(field) : null;

  const now = useRef({ field, existing, value, typed, warned, draft, skips });
  now.current = { field, existing, value, typed, warned, draft, skips };

  /** Focus for the step now shown: its box, so the keyboard stays or comes up; otherwise its button, which puts the keyboard away. */
  const focusStep = useCallback(() => {
    if (now.current.typed) input.current?.focus({ preventScroll: true });
    else (primary.current ?? nextButton.current)?.focus({ preventScroll: true });
  }, []);
  /** Shows the next step at once (in this tap), then focuses it: a phone only raises its keyboard for focus given inside a tap. */
  const move = useCallback(
    (change: () => void) => {
      flushSync(() => {
        setDraft(null);
        setWarned(null);
        change();
      });
      focusStep();
    },
    [focusStep],
  );
  /** On from the step showing `id`: the next step gone back over, or the next blank ahead. */
  const go = useCallback(
    (id: string) => move(() => setPass((p) => (p.at < p.done.length ? { ...p, at: p.at + 1 } : { ...p, done: [...p.done, id], at: p.done.length + 1 }))),
    [move],
  );
  const setSkipped = useCallback(
    (id: string, on: boolean) => {
      setSkips((s) => (on ? (s.includes(id) ? s : [...s, id]) : s.filter((x) => x !== id)));
    },
    [],
  );
  /** Records the blank as one the person leaves empty, as the check before export's skip does. */
  const leaveEmpty = useCallback(
    (id: string) => dispatch({ type: 'edit', update: (c) => (c.skipped?.includes(id) ? c : { ...c, skipped: [...(c.skipped ?? []), id] }) }),
    [dispatch],
  );
  const unskip = useCallback(
    (id: string) => dispatch({ type: 'edit', update: (c) => (c.skipped?.includes(id) ? { ...c, skipped: c.skipped.filter((x) => x !== id) } : c) }),
    [dispatch],
  );

  const skip = useCallback(() => {
    const { field: f, existing: had } = now.current;
    if (!f) return;
    // Passing an answered blank keeps its answer; an empty one is left empty and counted as skipped.
    if (!had) {
      leaveEmpty(f.id);
      setSkipped(f.id, true);
    }
    go(f.id);
  }, [go, leaveEmpty, setSkipped]);

  const tick = useCallback(
    (on: boolean) => {
      const { field: f, existing: had } = now.current;
      if (!f) return;
      // fillField ticks an empty checkbox and unticks a ticked one, as a tap on the page does.
      if (on !== !!had) fillField(f);
      if (on) unskip(f.id);
      else leaveEmpty(f.id);
      setSkipped(f.id, false);
      go(f.id);
    },
    [fillField, go, leaveEmpty, setSkipped, unskip],
  );

  const sign = useCallback(() => {
    const f = now.current.field;
    if (!f || (f.kind !== 'signature' && f.kind !== 'initials')) return;
    const role: ImageItem['role'] = f.kind;
    // Saved ink is placed (and on the blanks that repeat it) by fillField, as a tap on the page places it.
    const place = () => {
      fillField(f);
      unskip(f.id);
      setSkipped(f.id, false);
      go(f.id);
    };
    if (saved[role]) place();
    else requestInk(role, place);
  }, [fillField, go, requestInk, saved, setSkipped, unskip]);

  const next = useCallback(() => {
    const { field: f, existing: had, value: text, warned: said } = now.current;
    if (!f) return;
    if (f.kind === 'check') return had ? go(f.id) : tick(false);
    // A signature or initials not given: passed over, as Skip does.
    if (!isTyped(f.kind)) return had ? go(f.id) : skip();
    if (!text.trim()) {
      if (!had) return skip();
      answer(f, '');
      return go(f.id);
    }
    const same = had?.type === 'text' && had.text === text;
    const kept = said?.id === f.id && said.value === text;
    if (!same && !kept) {
      setSkipped(f.id, false);
      // Too long: written and flagged, as on the page, and the step stays so it can be shortened. Written, it is
      // no longer a blank ahead, so it is held as the step shown.
      if (answer(f, text)) {
        setWarned({ id: f.id, value: text });
        setPass((p) => (p.at < p.done.length ? p : { ...p, done: [...p.done, f.id], at: p.done.length }));
        return;
      }
    }
    go(f.id);
  }, [answer, go, setSkipped, skip, tick]);

  const back = useCallback(() => move(() => setPass((p) => ({ ...p, at: Math.max(0, Math.min(p.at, p.done.length) - 1) }))), [move]);
  const again = useCallback(() => move(() => setPass({ done: [], at: 0, only: now.current.skips })), [move]);
  const close = useCallback(() => {
    const { field: f, existing: had, value: text, draft: typing } = now.current;
    // What was typed in the box is kept, as leaving a box on the page keeps it.
    if (f && isTyped(f.kind) && typing?.id === f.id && text.trim() && !(had?.type === 'text' && had.text === text)) answer(f, text);
    onClose();
  }, [answer, onClose]);
  const removeInk = useCallback(() => {
    const had = now.current.existing;
    if (had) dispatch({ type: 'edit', select: null, update: (c) => ({ ...c, items: c.items.filter((it) => it.id !== had.id) }) });
  }, [dispatch]);

  useImperativeHandle(ref, () => ({ next, focus: focusStep }), [next, focusStep]);

  // A blank this pass is on can be filled from elsewhere (an answer copied into it): its step changes kind.
  useEffect(() => {
    if (!typed && document.activeElement === input.current) focusStep();
  }, [typed, focusStep]);

  const filled = filledIds(items);
  const answered = done.filter((id) => filled.has(id)).length;
  const skippedLeft = skips.filter((id) => !filled.has(id)).length;
  const share = field ? (spot.position - 1) / Math.max(1, spot.total) : 1;
  const ticked = field?.kind === 'check' && !!existing;
  const ink = existing?.type === 'image' ? existing : null;

  return (
    <div ref={root} className="guide">
      <div
        ref={sheet}
        className={`guide-sheet${field ? '' : ' is-done'}`}
        role="dialog"
        aria-modal="true"
        aria-label="Step by step"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          close();
        }}
      >
        <div className="guide-top">
          <span className="guide-count" aria-live="polite">
            {field ? `${spot.position} of ${spot.total}` : `${spot.total} of ${spot.total}`}
          </span>
          {field && <span className="guide-page">p{field.page + 1}</span>}
          <button type="button" className="icon-button guide-close" aria-label="Close" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <div className="guide-bar" aria-hidden="true">
          <span style={{ transform: `scaleX(${share})` }} />
        </div>
        {field && <Crop field={field} />}
        {field && (
          <h2 id="guide-label" className="guide-label">
            {stepLabel(field)}
          </h2>
        )}
        {/* The one box for every typed step: kept mounted (hidden on other steps) so focus, and a phone's keyboard, carry over. */}
        <input
          ref={input}
          hidden={!typed}
          className={`guide-input${long ? ' is-long' : ''}`}
          type="text"
          aria-labelledby="guide-label"
          aria-invalid={long || undefined}
          inputMode={keyboard?.inputMode ?? 'text'}
          autoComplete={keyboard?.autoComplete ?? 'off'}
          autoCapitalize={keyboard?.autoCapitalize ?? 'sentences'}
          autoCorrect={keyboard?.autoCorrect ?? 'off'}
          spellCheck={false}
          enterKeyHint="next"
          value={value}
          onChange={(e) => field && setDraft({ id: field.id, value: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            next();
          }}
        />
        {long && (
          <p className="guide-note" role="alert">
            Too long to fit. Shorten it.
          </p>
        )}
        {field?.kind === 'check' && (
          <div className="guide-choice">
            <button ref={primary} type="button" className={`button button-ink guide-big${ticked ? ' is-on' : ''}`} aria-pressed={ticked} onClick={() => tick(true)}>
              <Icon name="check" size={22} />
              Check
            </button>
            <button type="button" className="button button-quiet guide-big" onClick={() => tick(false)}>
              Leave empty
            </button>
          </div>
        )}
        {field && (field.kind === 'signature' || field.kind === 'initials') &&
          (ink ? (
            <div className="guide-ink">
              <img src={ink.src} alt={ink.role === 'signature' ? 'Your signature' : 'Your initials'} />
              <button type="button" className="link" onClick={removeInk}>
                Remove
              </button>
            </div>
          ) : (
            <button ref={primary} type="button" className="button button-ink guide-big guide-wide" onClick={sign}>
              <Icon name={field.kind} size={22} />
              {field.kind === 'initials' ? 'Initial' : 'Sign'}
            </button>
          ))}
        {field ? (
          <div className="guide-nav">
            <button type="button" className="button button-quiet" disabled={spot.position <= 1} onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={back}>
              <Icon name="back" size={18} />
              Back
            </button>
            <button type="button" className="button button-quiet" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={skip}>
              Skip
            </button>
            <button ref={nextButton} type="button" className="button button-ink" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={next}>
              Next
            </button>
          </div>
        ) : (
          <div className="guide-end">
            <h2 className="guide-done">Done</h2>
            <p className="guide-counts">{answered || skippedLeft ? [`${answered} filled`, skippedLeft && `${skippedLeft} skipped`].filter(Boolean).join(' · ') : 'Nothing left to fill'}</p>
            <div className="guide-end-actions">
              {skippedLeft > 0 && (
                <button ref={primary} type="button" className="button button-ink guide-big" onClick={again}>
                  Go through skipped
                </button>
              )}
              <button ref={skippedLeft ? undefined : primary} type="button" className="button button-ink guide-big" onClick={onDownload}>
                <Icon name="download" size={20} />
                Download
              </button>
              <button type="button" className="button button-quiet guide-big" onClick={onClose}>
                Close
              </button>
              {done.length > 0 && (
                <button type="button" className="link guide-back" onClick={back}>
                  Back
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
