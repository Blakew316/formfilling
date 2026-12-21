/**
 * Step by step on the whole screen, a part of the form at a time (src/ui/guideScreens.ts): the screen's blanks
 * listed on cards under their headings, each answered in its own row — typed in its box (which starts with the
 * answer already there, else what Auto-fill has for it), Yes or No, a tick, or signed. A typed answer is written
 * as its box is left, as typing on the page is; Next writes the rest shown, Auto-fill's included, and leaves the
 * rows still unanswered empty, as Skip did a step at a time. Return goes on to the next box.
 */
import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import type { Field, Item } from '../engine/types';
import { filledIds } from '../engine/blanks';
import type { GuideScreen } from './guideScreens';
import { rowLabel } from './guideScreens';
import { answerOn, answerWord, isTyped, keyboardFor, yesNoPartner } from './guideSteps';
import { Icon } from './Icons';
import type { WidgetOption, WidgetStep } from './widgetSteps';

/** Options of one answer past this many are picked from the phone's own list instead of buttons. */
const BUTTONS_MAX = 4;

/** The PDF's own form fields among the rows (src/ui/widgetSteps.ts): answered into the form's values, not the page. */
export interface FormRows {
  stepOf: (field: Field) => WidgetStep | undefined;
  /** What a typed field holds now. */
  text: (step: WidgetStep) => string;
  /** Holds an answer: text, a tick, an option picked, ink. */
  holds: (step: WidgetStep) => boolean;
  picked: (step: WidgetStep, option: WidgetOption) => boolean;
  pick: (field: Field, option: WidgetOption) => void;
}

export interface GuideListHandle {
  /** The native app's Next: on to the next box, or from the last (or none) on to the next screen. */
  next: () => void;
  /** Next, the button: writes the screen and goes on, unless an answer was just found too long. */
  advance: () => void;
  /** Writes what was typed and not written yet: as the guide closes, goes back or shows the page. */
  keep: () => void;
}

interface Props {
  ref?: Ref<GuideListHandle>;
  screen: GuideScreen;
  /** Which way the last move went, for the side the screen slides in from. */
  dir: 1 | -1;
  fields: readonly Field[];
  byId: ReadonlyMap<string, Field>;
  items: readonly Item[];
  /** What a typed row's box starts with: its answer, else what Auto-fill has for it. */
  valueOf: (field: Field) => string;
  /** The answer on the blank is too long for it. */
  longOf: (field: Field) => boolean;
  /** Writes a typed answer (useAnswer); true when it is too long for its blank. */
  write: (field: Field, text: string) => boolean;
  choose: (field: Field, yes: boolean) => void;
  tick: (field: Field, on: boolean) => void;
  sign: (field: Field) => void;
  removeInk: (field: Field) => void;
  /** Rows Next passes with no answer. */
  passOver: (fields: Field[]) => void;
  onNext: () => void;
  forms?: FormRows;
}

export function GuideList({ ref, screen, dir, fields, byId, items, valueOf, longOf, write, choose, tick, sign, removeInk, passOver, onNext, forms }: Props) {
  const root = useRef<HTMLDivElement>(null);
  /** What was typed in each box and not written yet. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  /** Answers said to be too long: Next again with them unchanged goes on, keeping them (flagged, as on the page). */
  const [warned, setWarned] = useState<Set<string>>(() => new Set());
  const [long, setLong] = useState<Set<string>>(() => new Set());
  const filled = filledIds(items);
  const rows = screen.cards.flatMap((c) => c.ids.flatMap((id) => byId.get(id) ?? []));
  const stepOf = (f: Field) => forms?.stepOf(f);
  /** Answered by typing: a printed blank of a typed kind, or a form's text field (whole, or in parts). */
  const typedRow = (f: Field) => {
    const step = stepOf(f);
    return step ? step.mode === 'text' || step.mode === 'parts' : isTyped(f.kind);
  };
  /** The typed answer a row holds now, '' for none. */
  const current = (f: Field) => {
    const step = stepOf(f);
    return step ? forms!.text(step) : (answerOn(f, items)?.text ?? '');
  };

  const flag = (id: string, on: boolean) =>
    setLong((s) => {
      if (s.has(id) === on) return s;
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  /** Writes one row's box when it changed the answer; true when that answer is too long for its blank. */
  const keepRow = (field: Field, text: string): boolean => {
    const had = current(field);
    if (!text.trim() ? !had : had === text) return false;
    const over = write(field, text);
    flag(field.id, over);
    return over;
  };
  const keepTyped = () => {
    for (const [id, text] of Object.entries(drafts)) {
      const field = byId.get(id);
      if (field) keepRow(field, text);
    }
    setDrafts({});
  };

  const answered = (f: Field) => {
    const step = stepOf(f);
    if (step) return forms!.holds(step);
    const other = f.kind === 'check' ? yesNoPartner(f, fields) : null;
    return filled.has(f.id) || (!!other && filled.has(other.id));
  };

  const next = () => {
    let stop: string | null = null;
    const passed: Field[] = [];
    for (const f of rows) {
      if (!typedRow(f)) {
        if (!answered(f)) passed.push(f);
        continue;
      }
      const text = drafts[f.id] ?? valueOf(f);
      if (!text.trim() && !current(f)) {
        passed.push(f);
        continue;
      }
      const over = keepRow(f, text) || (longOf(f) && (drafts[f.id] ?? text) === answerOn(f, items)?.text);
      if (over && !warned.has(f.id) && !stop) stop = f.id;
    }
    setDrafts({});
    if (stop) {
      const id = stop;
      setWarned((s) => new Set([...s, id]));
      root.current?.querySelector(`[data-row="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    if (passed.length) passOver(passed);
    onNext();
  };

  const boxes = () => [...(root.current?.querySelectorAll<HTMLInputElement>('input.glist-input') ?? [])];
  /** Return in a box: on to the next box, or away from the last. */
  const onward = (from: HTMLInputElement) => {
    const list = boxes();
    const to = list[list.indexOf(from) + 1];
    if (to) {
      to.focus({ preventScroll: true });
      to.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else from.blur();
  };

  const latest = useRef({ next, keepTyped, onward });
  latest.current = { next, keepTyped, onward };
  useImperativeHandle(
    ref,
    () => ({
      next: () => {
        const at = document.activeElement;
        if (at instanceof HTMLInputElement && boxes().includes(at) && boxes().indexOf(at) < boxes().length - 1) latest.current.onward(at);
        else latest.current.next();
      },
      advance: () => latest.current.next(),
      keep: () => latest.current.keepTyped(),
    }),
    [],
  );

  const lastBox = rows.filter(typedRow).pop()?.id;

  return (
    <div ref={root} className={`glist ${dir > 0 ? 'is-fwd' : 'is-back'}`}>
        {screen.cards.map((card, ci) => (
          <section key={card.ids[0] ?? ci} className="glist-group">
            {card.heading && card.heading !== screen.title && <h3 className="glist-heading">{card.heading}</h3>}
            <div className="glist-card">
              {card.ids.map((id, k) => {
                const f = byId.get(id);
                if (!f) return null;
                const label = rowLabel(f, fields, card.heading, k ? byId.get(card.ids[k - 1]) : undefined);
                const step = stepOf(f);
                if (step?.mode === 'choice') {
                  const options = step.options ?? [];
                  const on = options.map((o) => forms!.picked(step, o));
                  if (options.length > BUTTONS_MAX && !step.multi) {
                    const at = on.indexOf(true);
                    return (
                      <label key={id} data-row={id} className="glist-row is-typed">
                        <span className="glist-label">{label}</span>
                        <select className="glist-input" value={at < 0 ? '' : String(at)} onChange={(e) => e.target.value && forms!.pick(f, options[Number(e.target.value)])}>
                          <option value="" disabled />
                          {options.map((o, i) => (
                            <option key={i} value={String(i)}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  }
                  return (
                    <div key={id} data-row={id} className="glist-row is-choice">
                      <span className="glist-label">{label}</span>
                      <div className="glist-seg" role="group" aria-label={label}>
                        {options.map((o, i) => (
                          <button key={i} type="button" className={on[i] ? 'is-on' : ''} aria-pressed={on[i]} onClick={() => forms!.pick(f, o)}>
                            {o.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                }
                if (typedRow(f)) {
                  const value = drafts[id] ?? valueOf(f);
                  const over = long.has(id) || (drafts[id] === undefined && longOf(f));
                  const keyboard = keyboardFor(f);
                  return (
                    <label key={id} data-row={id} className={`glist-row is-typed${over ? ' is-long' : ''}`}>
                      <span className="glist-label">{label}</span>
                      <input
                        className="glist-input"
                        type="text"
                        value={value}
                        aria-invalid={over || undefined}
                        inputMode={keyboard.inputMode}
                        autoComplete={keyboard.autoComplete}
                        autoCapitalize={keyboard.autoCapitalize}
                        autoCorrect={keyboard.autoCorrect}
                        spellCheck={false}
                        enterKeyHint={id === lastBox ? 'done' : 'next'}
                        onChange={(e) => setDrafts((d) => ({ ...d, [id]: e.target.value }))}
                        onBlur={() => {
                          const text = drafts[id];
                          if (text === undefined) return;
                          keepRow(f, text);
                          setDrafts(({ [id]: _, ...rest }) => rest);
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                          e.preventDefault();
                          onward(e.currentTarget);
                        }}
                      />
                      {over && <span className="glist-note">Too long to fit. Shorten it.</span>}
                    </label>
                  );
                }
                const other = f.kind === 'check' && !step ? yesNoPartner(f, fields) : null;
                if (other) {
                  const yes = filled.has((answerWord(f) === 'yes' ? f : other).id);
                  const no = filled.has((answerWord(f) === 'no' ? f : other).id);
                  return (
                    <div key={id} data-row={id} className="glist-row is-choice">
                      <span className="glist-label">{label}</span>
                      <div className="glist-seg" role="group" aria-label={label}>
                        <button type="button" className={yes ? 'is-on' : ''} aria-pressed={yes} onClick={() => choose(f, true)}>
                          Yes
                        </button>
                        <button type="button" className={no ? 'is-on' : ''} aria-pressed={no} onClick={() => choose(f, false)}>
                          No
                        </button>
                      </div>
                    </div>
                  );
                }
                if (f.kind === 'check') {
                  const on = step ? forms!.holds(step) : filled.has(id);
                  return (
                    <button key={id} data-row={id} type="button" className={`glist-row is-check${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => tick(f, !on)}>
                      <span className="glist-label">{label}</span>
                      <span className="glist-box" aria-hidden="true">
                        <Icon name="check" size={16} />
                      </span>
                    </button>
                  );
                }
                const ink = items.find((it) => it.fieldId === id && it.type === 'image');
                return (
                  <div key={id} data-row={id} className="glist-row is-ink">
                    <span className="glist-label">{label}</span>
                    {ink?.type === 'image' ? (
                      <span className="glist-ink">
                        <img src={ink.src} alt={f.kind === 'initials' ? 'Your initials' : 'Your signature'} />
                        <button type="button" className="link" onClick={() => removeInk(f)}>
                          Remove
                        </button>
                      </span>
                    ) : (
                      <button type="button" className="button button-ink glist-sign" onClick={() => sign(f)}>
                        <Icon name={f.kind === 'initials' ? 'initials' : 'signature'} size={18} />
                        {f.kind === 'initials' ? 'Initial' : 'Sign'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
    </div>
  );
}
