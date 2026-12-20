/**
 * Step by step: one blank at a time, on a sheet under the document, so a form is filled on a phone without
 * aiming at blanks a millimetre tall. The page stays in view above the sheet and each step brings its blank
 * there, marked, with the words printed round it (src/ui/useGuideStage.ts); the sheet shows the blank's name
 * and one large box with the keyboard for that kind of answer, and what is typed shows in the blank on the page
 * as it will be written. A printed Yes / No question is answered with Yes or No, another checkbox with Check or
 * Leave empty, a signature or initials with Sign. A blank tapped on the page becomes the step shown. Which
 * blanks and in what order is src/ui/guideSteps.ts. The PDF's own form fields are steps among them, named by the
 * words printed round them, answered into the form's values (src/ui/useWidgetStep.ts, src/ui/WidgetChoice.tsx).
 *
 * Answers go through the editor as typing on the page does (src/ui/useAnswer.ts), so undo, autosave, the
 * printed templates, learning into the details, copying to repeating blanks and the too-long flag all
 * behave the same. One text box stays mounted from step to step and takes focus inside the tap that
 * moves on, so a phone's keyboard stays up between steps; the step buttons, and the blanks on the page,
 * never take focus from it (src/ui/press.ts, which is also what makes them work at all on an iPhone).
 *
 * Opened by itself as a document opens, the sheet waits for the page to be drawn and then rises; opened from
 * a tap it is up at once. It rides on a phone's keyboard, follows a drag down on its top edge, and goes back
 * down when closed. It is a dialog that leaves the page usable, so it does not dim it.
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { isOthersFor } from '../engine/autofill';
import { filledIds } from '../engine/blanks';
import { calmCaps } from '../engine/classify';
import { upperFirst } from '../engine/rowText';
import type { Field, ImageItem, TextItem } from '../engine/types';
import { useWorkspace } from './context';
import { checkForField, formatContext, textsForField } from './fill';
import { evenLines, isLong, spills } from './fit';
import { GuideEnd } from './GuideEnd';
import { NO_FOCUS, type GuideFocusStore } from './guideFocus';
import { haptic, pageDrawn, useDragToClose, usePrinted, useVisibleArea } from './guideHooks';
import { useSheetResize } from './useSheetResize';
import { aheadFrom, answerWord, calmSection, guideSpot, guideSteps, isTyped, keyboardFor, prefill, skippedSteps, stepTitle, yesNoPartner } from './guideSteps';
import { Icon } from './Icons';
import { withInk } from './inkColor';
import { keepFocus } from './press';
import { readingOrder } from './tabOrder';
import { useDialogFocus } from './useDialogFocus';
import { useWidgetStep } from './useWidgetStep';
import { isAnswered, isPicked, liveValues, nextMove, pickPatch, tickPatch, typedLimit, typedPatch, typedValue, withValues } from './widgetAnswers';
import { WidgetChoice } from './WidgetChoice';
import { widgetStepById, withWidgetFields, type WidgetOption } from './widgetSteps';
import '../styles/guide.css';

/** What Workspace and the app can do with an open guide. */
export interface GuideHandle {
  /** Next, as the button: the native app's Next lands here. */
  next: () => void;
  /** Focuses the step's box (or its button), inside the tap that opened the guide, so the keyboard comes up at once. */
  focus: () => void;
  /** Shows the step for blank `id`, tapped on the page: one gone through, one ahead, or another of the person's blanks. */
  goTo: (id: string) => void;
  /** The stage, the part of the screen above the sheet where the page shows: its top and bottom in client coordinates. */
  stage: () => { top: number; bottom: number } | null;
}

interface Props {
  ref?: Ref<GuideHandle>;
  /** Opened by itself as the document opened: it waits for the page to be drawn before it rises. */
  auto?: boolean;
  /** Writes a typed answer (useAnswer); true when it is too long for its blank. */
  answer: (field: Field, text: string) => boolean;
  /** Where the step shown and the answer being typed are told to the page (src/ui/guideFocus.ts). */
  focus: GuideFocusStore;
  /** The guide starts going down (Close, Escape, a drag, the end of the pass): the page can start going back as the sheet goes. */
  onLeave?: () => void;
  /** The guide has gone down: it can be taken off the screen. */
  onClose: () => void;
  /** Download from the end of the pass; the guide goes down as it starts. */
  onDownload: () => void;
}

/**
 * A pass through the blanks: those answered or skipped in it, in order, the step shown, for Go through skipped
 * the blanks it covers, and the blank tapped on the page that the blanks ahead now start from.
 */
interface Pass {
  done: string[];
  at: number;
  only: string[] | null;
  from: string | null;
}

export function Guide({ ref, auto = false, answer, focus: focusStore, onLeave, onClose, onDownload }: Props) {
  const { doc, state, dispatch, saved, fillField, requestInk } = useWorkspace();
  const items = state.present.items;
  // Opened with nothing left but blanks skipped before: it goes through those.
  const [pass, setPass] = useState<Pass>(() => {
    const input = { fields: doc.fields, items, skipped: state.present.skipped, isOthers: isOthersFor(doc.blocks, saved.profile), widgets: doc.widgets, formValues: state.present.formValues, sealed: doc.sealed };
    return { done: [], at: 0, only: guideSteps(input).length ? null : skippedSteps(input).map((f) => f.id), from: null };
  });
  /** Blanks skipped since the guide opened and still empty: the finish counts them and Go through skipped takes them. */
  const [skips, setSkips] = useState<string[]>([]);
  /** What the person typed in the box, for the step it was typed on. */
  const [draft, setDraft] = useState<{ id: string; value: string } | null>(null);
  /** An answer said to be too long: Next with it unchanged goes on, keeping it (flagged, as on the page). */
  const [warned, setWarned] = useState<{ id: string; value: string } | null>(null);
  /** Which way the last move went, for the side the next step slides in from. */
  const [dir, setDir] = useState<1 | -1>(1);
  /** wait: opened by itself, drawing before it rises; in: up; out: going down, then closed. */
  const [phase, setPhase] = useState<'wait' | 'in' | 'out'>(auto ? 'wait' : 'in');
  /** Shown at once, from a tap, it still eases in, from a few pixels lower. */
  const [entered, setEntered] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const stageArea = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  useDialogFocus(sheet);
  useVisibleArea(root);

  const isOthers = useMemo(() => isOthersFor(doc.blocks, saved.profile), [doc.blocks, saved.profile]);
  const byId = useMemo(() => new Map(withWidgetFields(doc.fields, doc.widgets).map((f) => [f.id, f])), [doc.fields, doc.widgets]);
  const formValues = state.present.formValues;
  const only = useMemo(() => (pass.only ? new Set(pass.only) : undefined), [pass.only]);
  const steps = useMemo(
    () => guideSteps({ fields: doc.fields, items, skipped: state.present.skipped, isOthers, only, widgets: doc.widgets, formValues, sealed: doc.sealed }),
    [doc.fields, items, state.present.skipped, isOthers, only, doc.widgets, formValues, doc.sealed],
  );
  // A page edit can renumber blanks; ones no longer in the document drop out of the pass.
  const done = useMemo(() => pass.done.filter((id) => byId.has(id)), [pass.done, byId]);
  const ahead = useMemo(() => {
    const seen = new Set(done);
    return aheadFrom(
      steps.filter((f) => !seen.has(f.id)),
      pass.from ? byId.get(pass.from) : null,
    ).map((f) => f.id);
  }, [steps, done, pass.from, byId]);
  const spot = guideSpot(ahead, done, pass.at);
  const field = spot.id ? (byId.get(spot.id) ?? null) : null;
  // One of the PDF's own form fields: its answer goes into the form's values, not onto the page as an item.
  const widget = useWidgetStep(field);
  const typed = !!field && (widget ? widget.typed : isTyped(field.kind));
  const existing = field ? items.find((it) => it.fieldId === field.id) : undefined;
  const holds = widget ? widget.answered : !!existing;
  const partner = field ? yesNoPartner(field, doc.fields) : null;
  const pageWidthOf = useCallback((page: number) => doc.pages[page]?.width ?? Infinity, [doc.pages]);
  const ctx = useMemo(() => formatContext(items, doc.fields, pageWidthOf), [items, doc.fields, pageWidthOf]);
  const value = field && typed ? (draft?.id === field.id ? draft.value : widget ? widget.start : prefill(field, items, saved.profile, new Date(), ctx)) : '';
  const pageWidth = field ? pageWidthOf(field.page) : Infinity;
  const long = !widget && !!field && typed && (warned?.id === field.id ? warned.value === value : existing?.type === 'text' && existing.text === value && isLong(existing, field, pageWidth));
  const keyboard = field && typed ? keyboardFor(field) : null;
  // The next few steps' pages are read ahead, so their names and captions are known when they come up.
  const upcoming = useMemo(() => ahead.slice(0, 4).flatMap((id) => byId.get(id) ?? []), [ahead, byId]);
  const printed = usePrinted(widget ? null : field, upcoming);

  // The answer in the box, laid out on its blank as Next will write it (its template, the document's date style,
  // one size with the answers on its line), shown on the page while it differs from what is written there.
  const replacing = typed && existing?.type === 'text' && existing.text !== value;
  const preview = useMemo((): { items: TextItem[]; long: boolean } | null => {
    if (!field || widget || !typed || !value.trim() || (existing?.type === 'text' && existing.text === value)) return null;
    const parts = withInk(textsForField(field, value.trim(), ctx), saved.inkColor) as TextItem[];
    const line = items.filter((it) => it.page === field.page && it.fieldId !== field.id);
    const laid = evenLines([...line, ...parts], doc.fields, pageWidthOf, ctx).slice(line.length) as TextItem[];
    return { items: laid, long: laid.some((it) => spills(field, it, pageWidthOf(field.page))) };
  }, [field, widget, typed, value, existing, ctx, saved.inkColor, items, doc.fields, pageWidthOf]);
  // A form field's answer being typed shows in its fields as it will be written (across its parts, one per cell).
  const wstep = widget?.step;
  const live = useMemo(() => liveValues(wstep, value, formValues), [wstep, value, formValues]);
  useLayoutEffect(() => {
    focusStore.set({ id: field?.id ?? null, preview: preview?.items ?? null, replacing: !!replacing, long: !!preview?.long, values: live });
  }, [focusStore, field, preview, replacing, live]);
  useLayoutEffect(() => () => focusStore.set(NO_FOCUS), [focusStore]);

  const now = useRef({ field, existing, holds, widget, partner, value, typed, warned, draft, skips, ahead, done, formValues });
  now.current = { field, existing, holds, widget, partner, value, typed, warned, draft, skips, ahead, done, formValues };

  // Opened by itself: up once the page is drawn (or soon regardless), never before.
  useEffect(() => {
    if (phase !== 'wait') return;
    let live = true;
    void pageDrawn(900).then(() => live && setPhase('in'));
    return () => {
      live = false;
    };
  }, [phase]);
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, []);
  /** Up and done moving (the 0.5s rise): only then does the sheet glide between step heights. */
  const [risen, setRisen] = useState(false);
  useEffect(() => {
    if (phase !== 'in') return;
    const t = window.setTimeout(() => setRisen(true), 520);
    return () => window.clearTimeout(t);
  }, [phase]);
  useSheetResize(sheet, phase === 'in' && risen);

  /** Focus for the step now shown: its box, so the keyboard stays or comes up; otherwise its button, which puts the keyboard away. */
  const focusStep = useCallback(() => {
    if (now.current.typed) input.current?.focus({ preventScroll: true });
    else (primary.current ?? nextButton.current)?.focus({ preventScroll: true });
  }, []);
  /** Shows the next step at once (in this tap), then focuses it: a phone only raises its keyboard for focus given inside a tap. */
  const move = useCallback(
    (change: () => void, way: 1 | -1 = 1) => {
      flushSync(() => {
        setDraft(null);
        setWarned(null);
        setDir(way);
        change();
      });
      focusStep();
    },
    [focusStep],
  );
  /** On from the step showing `id`: the next step gone back over, or the next blank ahead. */
  const go = useCallback(
    (id: string) => {
      haptic('select');
      move(() => setPass((p) => (p.at < p.done.length ? { ...p, at: p.at + 1 } : { ...p, done: [...p.done, id], at: p.done.length + 1 })));
    },
    [move],
  );
  const setSkipped = useCallback((id: string, on: boolean) => {
    setSkips((s) => (on ? (s.includes(id) ? s : [...s, id]) : s.filter((x) => x !== id)));
  }, []);
  /** Records the blank as one the person leaves empty, as the check before export's skip does. */
  const leaveEmpty = useCallback(
    (ids: string[]) => dispatch({ type: 'edit', update: (c) => (ids.every((id) => c.skipped?.includes(id)) ? c : { ...c, skipped: [...new Set([...(c.skipped ?? []), ...ids])] }) }),
    [dispatch],
  );
  const unskip = useCallback(
    (id: string) => dispatch({ type: 'edit', update: (c) => (c.skipped?.includes(id) ? { ...c, skipped: c.skipped.filter((x) => x !== id) } : c) }),
    [dispatch],
  );

  /** Writes what was typed in the box for the step shown, when it changed the answer: kept, as leaving a box on the page keeps it. True when written. */
  const keepTyped = useCallback(() => {
    const { field: f, existing: had, value: text, draft: typing, widget: w, formValues: values } = now.current;
    if (w && f && w.typed && typing?.id === f.id && text.trim() && text !== typedValue(w.step, values)) {
      dispatch({ type: 'edit', update: withValues(typedPatch(w.step, text)) });
      return true;
    }
    if (!f || w || !isTyped(f.kind) || typing?.id !== f.id || !text.trim() || (had?.type === 'text' && had.text === text)) return false;
    answer(f, text);
    return true;
  }, [answer, dispatch]);

  const skip = useCallback(() => {
    const { field: f, holds: had, partner: other } = now.current;
    if (!f) return;
    // Passing an answered blank keeps its answer; an empty one is left empty and counted as skipped.
    if (!had) {
      leaveEmpty(other ? [f.id, other.id] : [f.id]);
      setSkipped(f.id, true);
    }
    go(f.id);
  }, [go, leaveEmpty, setSkipped]);

  const tick = useCallback(
    (on: boolean) => {
      const { field: f, existing: had, widget: w } = now.current;
      if (!f) return;
      // fillField ticks an empty checkbox and unticks a ticked one, as a tap on the page does; a form's own box takes its value.
      if (w) dispatch({ type: 'edit', update: withValues(tickPatch(w.step, on)) });
      else if (on !== !!had) fillField(f);
      if (on) unskip(f.id);
      else leaveEmpty([f.id]);
      setSkipped(f.id, false);
      go(f.id);
    },
    [dispatch, fillField, go, leaveEmpty, setSkipped, unskip],
  );

  /** Answers a printed Yes / No question: ticks the one box and clears the other, as one change. */
  const choose = useCallback(
    (yes: boolean) => {
      const { field: f, partner: other } = now.current;
      if (!f || !other) return;
      const target = (answerWord(f) === 'yes') === yes ? f : other;
      const rest = target === f ? other : f;
      dispatch({
        type: 'edit',
        update: (c) => {
          const kept = c.items.filter((it) => it.fieldId !== rest.id);
          const items = kept.some((it) => it.fieldId === target.id) ? kept : [...kept, ...withInk([checkForField(target)], saved.inkColor)];
          const skipped = [...new Set([...(c.skipped ?? []).filter((id) => id !== target.id), rest.id])];
          return { ...c, items, skipped };
        },
      });
      setSkipped(f.id, false);
      go(f.id);
    },
    [dispatch, go, saved.inkColor, setSkipped],
  );

  /**
   * Picks an option of a form field's choice. One that answers it (a radio group, a list of one answer, boxes the
   * page says to check one of) is written, clearing the others, and the guide goes on; where several may be checked,
   * each press checks or clears its option and the step stays, held as the step shown now that it is answered.
   */
  const pick = useCallback(
    (option: WidgetOption) => {
      const { field: f, widget: w } = now.current;
      if (!f || !w) return;
      const step = w.step;
      if (!step.multi || (step.siblings && w.words.one)) {
        dispatch({ type: 'edit', update: (c) => (isPicked(step, option, c.formValues, doc.widgets) ? c : withValues(pickPatch(step, option, true, c.formValues, true))(c)) });
        unskip(f.id);
        setSkipped(f.id, false);
        return go(f.id);
      }
      dispatch({ type: 'edit', update: (c) => withValues(pickPatch(step, option, !isPicked(step, option, c.formValues, doc.widgets), c.formValues))(c) });
      unskip(f.id);
      setSkipped(f.id, false);
      setPass((p) => (p.at < p.done.length ? p : { ...p, done: [...p.done, f.id], at: p.done.length }));
    },
    [dispatch, doc.widgets, go, setSkipped, unskip],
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
    const { field: f, existing: had, partner: other, value: text, warned: said, widget: w, formValues: values } = now.current;
    if (!f) return;
    if (w) {
      // A form field's step: a typed answer changed is written; boxes not checked are left empty, which answers them.
      const move = nextMove(w.step, text, values, state.present.items, doc.widgets);
      if (move.write) dispatch({ type: 'edit', update: withValues(move.write) });
      if (move.then === 'skip') return skip();
      if (move.then === 'leave') leaveEmpty([f.id]);
      setSkipped(f.id, false);
      return go(f.id);
    }
    if (f.kind === 'check') {
      if (other) return had || filledIds(state.present.items).has(other.id) ? go(f.id) : skip();
      return had ? go(f.id) : tick(false);
    }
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
  }, [answer, dispatch, doc.widgets, go, leaveEmpty, setSkipped, skip, state.present.items, tick]);

  const back = useCallback(() => move(() => setPass((p) => ({ ...p, at: Math.max(0, Math.min(p.at, p.done.length) - 1) })), -1), [move]);
  const again = useCallback(() => move(() => setPass({ done: [], at: 0, only: now.current.skips, from: null })), [move]);

  /**
   * A blank tapped on the page becomes the step shown: a step gone through is gone back to; one ahead is asked
   * now, and the pass carries on from it; another of the person's blanks (answered or skipped before) is shown
   * as a step gone through. The other party's blanks, and ones already written on in the PDF, are not steps.
   */
  const goTo = useCallback(
    (tapped: string) => {
      const { field: f, ahead: rest, done: gone } = now.current;
      // A printed Yes / No question is one step, kept under the first of its boxes: either box goes to that step.
      const box = byId.get(tapped);
      const other = box ? yesNoPartner(box, doc.fields) : null;
      const steps = [...gone, ...rest];
      const id = box && other && (steps.includes(other.id) || (!steps.includes(tapped) && readingOrder(other, box) < 0)) ? other.id : tapped;
      const target = byId.get(id);
      if (!target || target.filled || isOthers(target)) return;
      if (f?.id === id) return focusStep();
      const wrote = keepTyped();
      haptic('select');
      move(
        () =>
          setPass((p) => {
            // The step left, just written, is one gone through now, so Back still reaches it.
            const done = wrote && f && !p.done.includes(f.id) ? [...p.done, f.id] : p.done;
            const i = done.indexOf(id);
            if (i >= 0) return { ...p, done, at: i };
            if (rest.includes(id)) return { ...p, done, at: done.length, from: id };
            return { ...p, done: [...done, id], at: done.length };
          }),
        f && readingOrder(target, f) < 0 ? -1 : 1,
      );
    },
    [byId, doc.fields, focusStep, isOthers, keepTyped, move],
  );

  /** The slide down under way (its timer), set once: a second Close or Escape while the sheet goes changes nothing. */
  const going = useRef(0);
  useEffect(() => () => window.clearTimeout(going.current), []);
  /** Down and away: the keyboard goes as the sheet slides off, the page starts going back meanwhile, and the guide is gone once it has. */
  const leave = useCallback(
    (then: () => void) => {
      if (going.current) return;
      input.current?.blur();
      setPhase('out');
      onLeave?.();
      going.current = window.setTimeout(then, 260);
    },
    [onLeave],
  );
  const close = useCallback(() => {
    if (going.current) return;
    keepTyped();
    leave(onClose);
  }, [keepTyped, leave, onClose]);
  const removeInk = useCallback(() => {
    const had = now.current.existing;
    if (had) dispatch({ type: 'edit', select: null, update: (c) => ({ ...c, items: c.items.filter((it) => it.id !== had.id) }) });
  }, [dispatch]);

  const stage = useCallback(() => {
    const area = stageArea.current;
    if (!area) return null;
    // The dock covers what is visible (useVisibleArea), so its top is the visible area's; the stage is laid out inside it.
    const top = (window.visualViewport?.offsetTop ?? 0) + area.offsetTop;
    return { top, bottom: top + area.offsetHeight };
  }, []);

  // One handle for the guide's whole life, calling through to this render's functions: a handle remade when an
  // answer changes `next` would be unset while that commit's effects run, and the step published there frames
  // the page through `stage`.
  const latest = useRef({ next, focusStep, goTo, stage });
  latest.current = { next, focusStep, goTo, stage };
  useImperativeHandle(
    ref,
    () => ({
      next: () => latest.current.next(),
      focus: () => latest.current.focusStep(),
      goTo: (id: string) => latest.current.goTo(id),
      stage: () => latest.current.stage(),
    }),
    [],
  );

  // Escape closes, wherever focus is (the page stays usable beside the guide), unless a dialog over it takes Escape.
  const closeNow = useRef(close);
  closeNow.current = close;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      closeNow.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A blank this pass is on can be filled from elsewhere (an answer copied into it): its step changes kind.
  useEffect(() => {
    if (!typed && document.activeElement === input.current) focusStep();
  }, [typed, focusStep]);

  // The end of the pass: a firmer tap.
  useEffect(() => {
    if (!field && pass.done.length) haptic('success');
  }, [field, pass.done.length]);

  const dragHandlers = useDragToClose(sheet, close);

  const filled = filledIds(items);
  /** A blank holds an answer: an item on it, or, for a form field's step, its values. */
  const holdsAnswer = (id: string) => {
    const own = widgetStepById(doc.widgets, id);
    return own ? isAnswered(own, formValues, items, doc.widgets) : filled.has(id);
  };
  // A Yes / No question counts as answered by either of its boxes.
  const answered = done.filter((id) => {
    const f = byId.get(id);
    const other = f && yesNoPartner(f, doc.fields);
    return holdsAnswer(id) || (!!other && filled.has(other.id));
  }).length;
  const skippedLeft = skips.filter((id) => !holdsAnswer(id)).length;
  const share = field ? (spot.position - 1) / Math.max(1, spot.total) : 1;
  const ticked = field?.kind === 'check' && holds;
  const yesOn = !!field && !!partner && filled.has((answerWord(field) === 'yes' ? field : partner).id);
  const noOn = !!field && !!partner && filled.has((answerWord(field) === 'no' ? field : partner).id);
  const ink = existing?.type === 'image' ? existing : null;
  // A Yes / No pair asks its question: in a table, its row and column ("Pet 1 · Neutered?", told apart in
  // detection), else the question printed by it. Any other blank is titled by its printed caption, or by the
  // words printed with it when detection named it nothing. Until those words are read the title waits, empty,
  // rather than showing "Yes or no" or "Blank" and then changing (the pages of the next steps are read ahead).
  const fieldSection = field?.section?.trim() ?? '';
  const asked = fieldSection.includes(' · ')
    ? upperFirst(calmSection(fieldSection))
    : printed.known
      ? printed.question || upperFirst(calmCaps(fieldSection))
      : '';
  const label = !field
    ? ''
    : widget
      ? widget.words.title
      : partner
      ? asked || (printed.known ? 'Yes or no' : '')
      : printed.name?.name || (printed.known ? stepTitle(field, doc.fields) : '');
  // The line over the title: a lone checkbox's question; else the blank's section (where on the form it sits),
  // unless the title already says it, and its printed date format, or the words printed before it.
  const calmed = fieldSection && upperFirst(calmSection(fieldSection));
  const section = calmed && !partner && !label.toLowerCase().includes(calmed.toLowerCase()) ? calmed : '';
  const caption = !field ? '' : widget ? widget.words.caption : field.kind === 'check' ? (partner ? '' : printed.question) : [section, field.dateHint].filter(Boolean).join(' · ') || printed.name?.before || '';

  return (
    <div ref={root} className={`guide is-${phase}${entered ? ' is-entered' : ''}${auto ? ' is-auto' : ''}`}>
      <div className="guide-dock">
        {/* The page shows through here, above the sheet; useGuideStage brings each step's blank into it. */}
        <div ref={stageArea} className="guide-stage" />
        <div ref={sheet} className="guide-sheet" role="dialog" aria-label="Step by step" tabIndex={-1} {...keepFocus}>
          <div className="guide-top" {...dragHandlers}>
            <span className="guide-grip" aria-hidden="true" />
            <span className="guide-count" aria-live="polite">
              {field ? `${spot.position} of ${spot.total}` : `${spot.total} of ${spot.total}`}
            </span>
            {field && <span className="guide-page">P{field.page + 1}</span>}
            <button type="button" className="icon-button guide-close" aria-label="Close" onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          <div className="guide-bar" aria-hidden="true">
            <span style={{ transform: `scaleX(${share})` }} />
          </div>
          {field && (
            <div key={field.id} className={`guide-step ${dir > 0 ? 'is-fwd' : 'is-back'}`}>
              {caption && <p className="guide-caption">{caption}</p>}
              <h2 id="guide-label" className={`guide-label${label.length > 34 ? ' is-long' : ''}`}>
                {label}
              </h2>
            </div>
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
            maxLength={widget ? typedLimit(widget.step) : undefined}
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
          {field && partner && (
            <div className="guide-choice">
              <button ref={primary} type="button" className={`button button-quiet guide-big${yesOn ? ' is-on' : ''}`} aria-pressed={yesOn} onClick={() => choose(true)}>
                Yes
              </button>
              <button type="button" className={`button button-quiet guide-big${noOn ? ' is-on' : ''}`} aria-pressed={noOn} onClick={() => choose(false)}>
                No
              </button>
            </div>
          )}
          {widget?.step.mode === 'choice' && <WidgetChoice view={widget} values={formValues} primary={primary} onPick={pick} />}
          {field?.kind === 'check' && !partner && (!widget || widget.step.mode === 'check') && (
            <div className="guide-choice">
              <button ref={primary} type="button" className={`button button-quiet guide-big${ticked ? ' is-on' : ''}`} aria-pressed={ticked} onClick={() => tick(true)}>
                <Icon name="check" size={22} />
                Check
              </button>
              <button type="button" className="button button-quiet guide-big" onClick={() => tick(false)}>
                Leave empty
              </button>
            </div>
          )}
          {field &&
            (field.kind === 'signature' || field.kind === 'initials') &&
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
              <button type="button" className="button button-quiet" disabled={spot.position <= 1} onClick={back}>
                <Icon name="back" size={18} />
                Back
              </button>
              <button type="button" className="button button-quiet" onClick={skip}>
                Skip
              </button>
              <button ref={nextButton} type="button" className="button button-ink" onClick={next}>
                Next
              </button>
            </div>
          ) : (
            <GuideEnd
              primary={primary}
              answered={answered}
              skipped={skippedLeft}
              onAgain={again}
              onDownload={() => {
                onDownload();
                leave(onClose);
              }}
              onClose={() => leave(onClose)}
              onBack={done.length > 0 ? back : undefined}
            />
          )}
        </div>
      </div>
    </div>
  );
}
