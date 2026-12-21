/**
 * What a widget step (src/ui/widgetSteps.ts) holds and what an answer to it writes, in the editor's form values
 * (Content.formValues, by field name), which the page's own form fields show and the export writes into the PDF:
 * typed text fitted to its field or cut across its parts, a pick, a tick; and which steps are still to ask for and
 * count as blanks left. Pure, so all of it is tested on made-up widgets.
 */
import { formValueFor } from '../engine/autofill';
import { coverBoxes, covered } from '../engine/blanks';
import { joinChoice, splitChoice } from '../engine/choice';
import type { Profile } from '../engine/profile';
import { fitCells } from '../engine/template';
import type { Field, FieldKind, FormWidget, Item } from '../engine/types';
import type { Content } from '../state/editor';
import { parseDate } from './format';
import { boxChecked, boxValue } from './widgetLook';
import { widgetSteps, type WidgetOption, type WidgetStep } from './widgetSteps';

/** The value a field holds: what was written in the editor, else what the file holds. */
export function valueOf(w: Pick<FormWidget, 'name' | 'value'>, values: Readonly<Record<string, string>>): string {
  return values[w.name] ?? w.value;
}

/** Steps whose answer is typed in the guide's box. */
export const isTypedStep = (step: WidgetStep) => step.mode === 'text' || step.mode === 'parts';

/** The answer a typed step holds, as the person reads it: the parts joined ("123-45-6789"); '' when empty. */
export function typedValue(step: WidgetStep, values: Readonly<Record<string, string>>): string {
  if (step.mode === 'text') return valueOf(step.widgets[0], values);
  if (step.mode !== 'parts') return '';
  const parts = step.widgets.map((w) => valueOf(w, values).trim());
  return parts.some(Boolean) ? parts.join(step.joiner) : '';
}

/** Whether an option of a choice is picked. */
export function isPicked(step: WidgetStep, option: WidgetOption, values: Readonly<Record<string, string>>, all: readonly FormWidget[]): boolean {
  const value = valueOf(option.widgets[0], values);
  if (step.list) return step.multi ? splitChoice(value).includes(option.value) : value === option.value;
  if (step.siblings) return boxChecked(option.widgets[0], value, all as FormWidget[]);
  return value === option.value;
}

/** Whether the step holds an answer: text typed, an option picked, the box ticked, the ink placed. */
export function isAnswered(step: WidgetStep, values: Readonly<Record<string, string>>, items: readonly Item[], all: readonly FormWidget[]): boolean {
  if (step.mode === 'text' || step.mode === 'parts') return !!typedValue(step, values).trim();
  if (step.mode === 'choice') return step.options!.some((o) => isPicked(step, o, values, all));
  if (step.mode === 'check') return boxChecked(step.widgets[0], valueOf(step.widgets[0], values), all as FormWidget[]);
  return items.some((it) => it.fieldId === step.id);
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * An answer typed whole, cut into its parts: a date read as a date ("Jan 5, 2025", "1/5/25") and written month, day
 * and year; otherwise by what separates the parts when they fit ("123 45 6789"), else character by character
 * ("123456789", what is over the parts' room left out).
 */
export function splitParts(text: string, lengths: readonly number[], date = false): string[] {
  const t = text.trim();
  if (!t) return lengths.map(() => '');
  const d = date && lengths.length === 3 ? parseDate(t) : null;
  if (d) {
    const year = String(d.getFullYear());
    return [pad2(d.getMonth() + 1), pad2(d.getDate()), lengths[2] >= 4 ? year : year.slice(-lengths[2])];
  }
  const groups = t.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (groups.length === lengths.length && groups.every((g, i) => g.length <= lengths[i])) return groups;
  const chars = groups.join('');
  let at = 0;
  return lengths.map((n) => {
    const part = chars.slice(at, at + n);
    at += n;
    return part;
  });
}

/** What a typed answer writes: the field's value, fitted to its cells or its length; or each part's. */
export function typedPatch(step: WidgetStep, typed: string): Record<string, string> {
  const text = typed.trim();
  if (step.mode === 'parts') {
    const parts = splitParts(text, step.lengths!, step.field.kind === 'date');
    return Object.fromEntries(step.names.map((n, i) => [n, parts[i]]));
  }
  const w = step.widgets[0];
  const value = w.comb && w.maxLength ? fitCells(text, w.maxLength) : w.maxLength ? text.slice(0, w.maxLength) : text;
  return { [w.name]: value };
}

/**
 * What picking (or, with `on` false, unpicking) an option writes. One answer: the option's value, which clears the
 * others; sibling boxes the page asks to take one of (`one`) clear the rest too. Several: the option added to or
 * taken from the list, or its own box ticked or cleared.
 */
export function pickPatch(step: WidgetStep, option: WidgetOption, on: boolean, values: Readonly<Record<string, string>>, one = false): Record<string, string> {
  if (step.list) {
    if (!step.multi) return { [option.name]: on ? option.value : '' };
    const now = splitChoice(valueOf(option.widgets[0], values)).filter((v) => v !== option.value);
    return { [option.name]: joinChoice(on ? [...now, option.value] : now) };
  }
  if (step.siblings) {
    const patch: Record<string, string> = { [option.name]: boxValue(option.widgets[0], on) };
    if (on && one) for (const o of step.options!) if (o !== option) patch[o.name] = '';
    return patch;
  }
  return { [option.name]: on ? option.value : '' };
}

/** What ticking or clearing a box alone writes. */
export function tickPatch(step: WidgetStep, on: boolean): Record<string, string> {
  return { [step.names[0]]: boxValue(step.widgets[0], on) };
}

/** Kinds a split answer is filled in from the person's details: their phone or ZIP, not a date that may be any. */
const PART_FILLS = new Set<FieldKind>(['phone', 'zip']);

/**
 * What a typed step's box starts with: the answer the fields hold, so going back shows it; otherwise what Auto-fill
 * writes in a field whose name or tooltip says what it asks for (the saved detail, in a form the field accepts), and
 * the person's phone or ZIP across the parts that make one.
 */
export function typedPrefill(step: WidgetStep, values: Readonly<Record<string, string>>, profile: Profile, today: Date): string {
  const held = typedValue(step, values);
  if (held.trim() || !isTypedStep(step)) return held;
  const w = step.widgets[0];
  if (step.mode === 'parts') return PART_FILLS.has(step.field.kind) ? formValueFor({ ...w, kind: step.field.kind, maxLength: undefined, comb: undefined }, profile, today) : '';
  return w.kind === 'unknown' ? '' : formValueFor(w, profile, today);
}

/** A signature field with a printed signature or initials blank across it: the printed blank is the step. */
function shadowed(step: WidgetStep, fields: readonly Field[]): boolean {
  if (step.mode !== 'sign') return false;
  const r = step.field.rect;
  return fields.some(
    (f) =>
      (f.kind === 'signature' || f.kind === 'initials') &&
      f.page === step.field.page &&
      Math.min(f.rect.x + f.rect.w, r.x + r.w) - Math.max(f.rect.x, r.x) > 0 &&
      Math.min(f.rect.y + f.rect.h, r.y + r.h + 6) - Math.max(f.rect.y, r.y - 6) > 0,
  );
}

export interface WidgetStepInput {
  widgets: readonly FormWidget[];
  formValues: Readonly<Record<string, string>>;
  items: readonly Item[];
  /** Steps the person chose to leave empty. */
  skipped?: readonly string[];
  /** A second pass over these only (Go through skipped). */
  only?: ReadonlySet<string>;
  /** A signed document: its signature fields are not asked for. */
  sealed?: boolean;
  /** The printed blanks: a signature field under a printed signature blank is asked there, once. */
  fields?: readonly Field[];
}

/** Whether a step is asked for at all: a signature field not on a signed document, nor where a printed blank asks it. */
export function asksSign(step: WidgetStep, sealed: boolean | undefined, fields: readonly Field[] = []): boolean {
  return step.mode !== 'sign' || (!sealed && !shadowed(step, fields));
}

/** The widget steps still to ask for, in reading order: not answered, not skipped (unless `only`), not under a whiteout. */
export function openWidgetSteps({ widgets, formValues, items, skipped, only, sealed, fields }: WidgetStepInput): WidgetStep[] {
  if (!widgets.length) return [];
  const skip = new Set(skipped);
  const boxes = coverBoxes(items);
  return widgetSteps(widgets).filter(
    (s) => (only ? only.has(s.id) : !skip.has(s.id)) && asksSign(s, sealed, fields) && !covered(s.field, boxes) && !isAnswered(s, formValues, items, widgets),
  );
}

/**
 * What Next does on a widget step showing `typed` in the guide's box: the values it writes, then whether it goes on
 * ('go'), passes an empty step over as skipped ('skip'), or leaves boxes empty, which is their answer ('leave').
 * A typed answer changed is written (emptied, it clears the fields); one unchanged just goes on.
 */
export function nextMove(step: WidgetStep, typed: string, values: Readonly<Record<string, string>>, items: readonly Item[], all: readonly FormWidget[]): { write?: Record<string, string>; then: 'go' | 'skip' | 'leave' } {
  const answered = isAnswered(step, values, items, all);
  if (isTypedStep(step)) {
    if (!typed.trim()) return answered ? { write: typedPatch(step, ''), then: 'go' } : { then: 'skip' };
    return typed.trim() === typedValue(step, values).trim() ? { then: 'go' } : { write: typedPatch(step, typed), then: 'go' };
  }
  if (answered) return { then: 'go' };
  return step.mode === 'check' || (step.mode === 'choice' && !step.list) ? { then: 'leave' } : { then: 'skip' };
}

/** The form values an answer writes, as an editor update: the content unchanged when they hold those values already. */
export function withValues(patch: Readonly<Record<string, string>>): (c: Content) => Content {
  return (c) => (Object.entries(patch).some(([name, value]) => c.formValues[name] !== value) ? { ...c, formValues: { ...c.formValues, ...patch } } : c);
}

/** The typed answer shown live in the fields while the guide's box holds something other than what they hold; null when it would change nothing. */
export function liveValues(step: WidgetStep | undefined, typed: string, values: Readonly<Record<string, string>>): Record<string, string> | null {
  return step && isTypedStep(step) && typed !== typedValue(step, values) ? typedPatch(step, typed) : null;
}

/** The longest answer the guide's box takes for a step: a plain field's own limit; none for a comb (separators drop) or parts. */
export const typedLimit = (step: WidgetStep): number | undefined => (step.mode === 'text' && !step.widgets[0].comb ? step.widgets[0].maxLength : undefined);

const signLists = new WeakMap<readonly FormWidget[], WeakMap<readonly Field[], Field[]>>();

/**
 * The signature fields asked for, as blanks the page shows and signs as it does a printed signature line: not on a
 * signed document, nor under a printed signature blank. One list per document and its blanks.
 */
export function signFields(widgets: readonly FormWidget[], sealed: boolean, fields: readonly Field[]): readonly Field[] {
  if (sealed || !widgets.some((w) => w.type === 'signature')) return [];
  let inner = signLists.get(widgets);
  if (!inner) signLists.set(widgets, (inner = new WeakMap()));
  let out = inner.get(fields);
  if (!out) inner.set(fields, (out = widgetSteps(widgets).filter((s) => s.mode === 'sign' && asksSign(s, sealed, fields)).map((s) => s.field)));
  return out;
}

/** Steps counted as blanks left (the panel, the check before export): typed ones, lists and signatures; a box left empty is an answer. */
export const countsAsBlank = (step: WidgetStep) => step.mode !== 'check' && !(step.mode === 'choice' && !step.list);

/** The widget steps the panel and the check before export count as left: the open ones that are not boxes. */
export function widgetBlanksLeft(input: Omit<WidgetStepInput, 'only'>): WidgetStep[] {
  return openWidgetSteps(input).filter(countsAsBlank);
}

/** The widget steps that count as blanks in all, answered or not (the "12" of "3 of 12 left"). */
export function widgetBlanks(widgets: readonly FormWidget[], sealed?: boolean, fields: readonly Field[] = []): WidgetStep[] {
  return widgetSteps(widgets).filter((s) => countsAsBlank(s) && asksSign(s, sealed, fields));
}
