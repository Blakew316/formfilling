/**
 * Step by step for a fillable PDF's own fields (its AcroForm widgets): which steps they make and what each is called
 * before the page's words are read. Pure, so all of it is tested on made-up widgets; src/ui/Guide.tsx asks the steps, src/ui/widgetTitle.ts names them from the page.
 *
 * One step per answer, ids "widget-" and the id of its first widget (also the id of that widget's box on the page):
 * - a text field once, however many copies of it the form has (they share one value);
 * - the parts of one answer split over small fields side by side (an SSN in 3, 2 and 4 characters, a date as
 *   month, day and year, an EIN in 2 and 7) one step, typed whole and written across them (src/ui/widgetParts.ts);
 * - a radio group, boxes of one name standing for different answers, or sibling boxes ("c1_1[0]" … "c1_1[6]") one
 *   choice, a button per option; a list (dropdown) its options;
 * - a box alone Check or Leave empty; a signature field Sign, with the app's own signing.
 * Read-only fields are not steps. Each step is also a Field (`field`) where it sits on the page, so the guide's
 * order, framing, ring, the dimming of the rest and taps on the page treat it as they treat a printed blank. What a
 * step holds and what an answer writes is src/ui/widgetAnswers.ts.
 */
import { blankLabel } from '../engine/blanks';
import type { Field, FieldKind, FormWidget, Rect } from '../engine/types';
import { readingOrder } from './tabOrder';
import { partPattern, partRuns, type Unit } from './widgetParts';
import { boxValue, widgetFontSize } from './widgetLook';
import { nameWords, namesPart, tooltipWords, valueWords } from './widgetWords';

/** The start of a widget step's id. */
export const WIDGET_STEP = 'widget-';

/** True for the id of a widget step (rather than a printed blank). */
export const isWidgetStep = (id: string | null | undefined): boolean => !!id && id.startsWith(WIDGET_STEP);

export type WidgetMode = 'text' | 'parts' | 'choice' | 'check' | 'sign';

export interface WidgetOption {
  /** What picking it writes into `name`. */
  value: string;
  /** The field it writes: the group's, or for sibling boxes its own. */
  name: string;
  /** Its words as the file gives them (its caption, else its export value read as words); '' when only the page can say. */
  label: string;
  /** Its tooltip as words, for when nothing else names it. */
  tip: string;
  /** Its boxes on the page. */
  widgets: FormWidget[];
}

/** What named a step before the page's words are read; the guide prefers printed words over a weak name or none. */
export type TitleFrom = 'caption' | 'tooltip' | 'name' | 'weak' | 'none';

export interface WidgetStep {
  id: string;
  mode: WidgetMode;
  /** Every widget it stands for: the parts left to right, the options' boxes, or the copies of one field. */
  widgets: FormWidget[];
  /** The field names it writes, left to right. */
  names: string[];
  /** parts: how many characters each part takes. */
  lengths?: number[];
  /** parts: what joins them as they read ("123-45-6789", "01/31/2025"). */
  joiner?: string;
  /** parts: one of several answers in one row of fields (four dates side by side): the first one's id and which this is. */
  run?: { head: string; index: number };
  /** choice: the options, in reading order. */
  options?: WidgetOption[];
  /** choice: several may be picked (a list that takes several, sibling boxes); otherwise picking one is the answer. */
  multi?: boolean;
  /** choice: sibling boxes, each a field of its own. */
  siblings?: boolean;
  /** choice: a list (dropdown). */
  list?: boolean;
  /** The step as a blank: where it is, its kind, and its title as far as the file says it (`label`). */
  field: Field;
  titleFrom: TitleFrom;
}

const steps = new WeakMap<readonly FormWidget[], WidgetStep[]>();
const byId = new WeakMap<readonly FormWidget[], Map<string, WidgetStep>>();
const byWidget = new WeakMap<readonly FormWidget[], Map<string, string>>();
const rectsByPage = new WeakMap<readonly FormWidget[], Map<number, Rect[]>>();

/** The steps of a document's widgets, in reading order; worked out once per list of widgets. */
export function widgetSteps(widgets: readonly FormWidget[]): WidgetStep[] {
  let out = steps.get(widgets);
  if (!out) steps.set(widgets, (out = buildSteps(widgets)));
  return out;
}

/** A widget step by its id. */
export function widgetStepById(widgets: readonly FormWidget[], id: string | null | undefined): WidgetStep | undefined {
  if (!isWidgetStep(id)) return undefined;
  let map = byId.get(widgets);
  if (!map) byId.set(widgets, (map = new Map(widgetSteps(widgets).map((s) => [s.id, s]))));
  return map.get(id!);
}

/** The id of the step a widget belongs to; undefined for one that is no step (read-only). */
export function stepIdOf(widgets: readonly FormWidget[], widgetId: string): string | undefined {
  let map = byWidget.get(widgets);
  if (!map) {
    map = new Map();
    for (const s of widgetSteps(widgets)) for (const w of s.widgets) map.set(w.id, s.id);
    byWidget.set(widgets, map);
  }
  return map.get(widgetId);
}

/**
 * The step of the form field under a tap at (x, y) in page points, with the field's area: the smallest whose box, grown
 * by `slack`, holds the point. Not a signature field, which the page draws as a blank taking its own taps. Null for none.
 */
export function widgetStepAt(widgets: readonly FormWidget[], page: number, x: number, y: number, slack = 3): { id: string; area: number } | null {
  let best: { id: string; area: number } | null = null;
  for (const { id: own, page: p, rect: r, type } of widgets) {
    if (p !== page || type === 'signature' || x < r.x - slack || x > r.x + r.w + slack || y < r.y - slack || y > r.y + r.h + slack) continue;
    const id = stepIdOf(widgets, own);
    if (id && (!best || r.w * r.h < best.area)) best = { id, area: r.w * r.h };
  }
  return best;
}

/** The boxes of every widget on a page (the very rects of the widgets), for the words finders to tell fields apart. */
export function pageRects(widgets: readonly FormWidget[], page: number): Rect[] {
  let map = rectsByPage.get(widgets);
  if (!map) rectsByPage.set(widgets, (map = new Map()));
  let out = map.get(page);
  if (!out) map.set(page, (out = widgets.filter((w) => w.page === page).map((w) => w.rect)));
  return out;
}

/** Choice steps' places in reading order: their first box (see orderSpot). */
const orderRects = new WeakMap<object, Rect>();

/**
 * Where a step falls in reading order: a choice of boxes where its first box sits, as a group is reached at its first
 * option, not at the middle of its area (that would put a field printed beside its last option before the group);
 * any other step, printed blank or field, where it is.
 */
export function orderSpot<T extends Pick<Field, 'id' | 'page' | 'rect'>>(f: T): Pick<Field, 'id' | 'page' | 'rect'> {
  const rect = orderRects.get(f);
  return rect ? { id: f.id, page: f.page, rect } : f;
}

const fieldLists = new WeakMap<readonly FormWidget[], WeakMap<readonly Field[], Field[]>>();

/** The printed blanks and the widget steps as blanks, in one list (for the guide's framing and the page's taps). */
export function withWidgetFields(fields: readonly Field[], widgets: readonly FormWidget[]): readonly Field[] {
  if (!widgets.length) return fields;
  let inner = fieldLists.get(widgets);
  if (!inner) fieldLists.set(widgets, (inner = new WeakMap()));
  let out = inner.get(fields);
  if (!out) inner.set(fields, (out = [...fields, ...widgetSteps(widgets).map((s) => s.field)]));
  return out;
}

const box = (w: FormWidget) => w.type === 'checkbox' || w.type === 'radio';

function union(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

/** The name without its last index ("…c1_1[3]" is "…c1_1"); the name itself when it ends in none. */
const baseName = (name: string) => name.replace(/\[\d+\]$/, '');

function buildSteps(all: readonly FormWidget[]): WidgetStep[] {
  const usable = all.filter((w) => !w.readOnly && w.rect.w >= 1 && w.rect.h >= 1).sort(readingOrder);
  const units = new Map<string, Unit>();
  for (const w of usable) {
    const unit = units.get(w.name);
    if (unit) unit.widgets.push(w);
    else units.set(w.name, { name: w.name, widgets: [w] });
  }
  const out: WidgetStep[] = [];
  const lone: Unit[] = [];
  const texts: Unit[] = [];
  for (const unit of units.values()) {
    const type = unit.widgets[0].type;
    if (type === 'text') texts.push(unit);
    else if (type === 'select') out.push(listStep(unit));
    else if (type === 'signature') out.push(signStep(unit));
    else if (type === 'radio' || new Set(unit.widgets.filter(box).map((w) => w.exportValue ?? '')).size > 1) out.push(pickStep(unit));
    else lone.push(unit);
  }
  // Sibling boxes ("c1_1[0]" … "c1_1[6]") on one page answer one question; a box alone is a step of its own.
  const families = new Map<string, Unit[]>();
  for (const unit of lone) {
    const base = baseName(unit.name);
    const key = base === unit.name ? `\n${unit.name}` : `${unit.widgets[0].page}\n${base}`;
    (families.get(key) ?? families.set(key, []).get(key)!).push(unit);
  }
  for (const family of families.values()) out.push(family.length > 1 ? siblingStep(family) : checkStep(family[0]));
  const inParts = new Set<Unit>();
  for (const run of partRuns(texts, usable)) {
    const made = run.map((chunk) => partsStep(chunk));
    if (made.length > 1) nameRun(made);
    out.push(...made);
    for (const unit of run.flat()) inParts.add(unit);
  }
  for (const unit of texts) if (!inParts.has(unit)) out.push(textStep(unit));
  return out.sort((a, b) => readingOrder(orderSpot(a.field), orderSpot(b.field)));
}

/**
 * Several answers in one row of fields ("9. Year or period requested", then three more dates without words of
 * their own): those the file names nothing take the first one's title, numbered ("Year or period requested · 2").
 */
function nameRun(made: WidgetStep[]): void {
  const head = made[0];
  made.forEach((s, index) => (s.run = { head: head.id, index }));
  if (head.titleFrom !== 'caption' && head.titleFrom !== 'tooltip' && head.titleFrom !== 'name') return;
  const bare = made.filter((s, k) => k > 0 && (s.titleFrom === 'none' || s.titleFrom === 'weak'));
  if (!bare.length) return;
  const title = head.field.label;
  for (const s of bare) {
    s.field.label = `${title} · ${s.run!.index + 1}`;
    s.titleFrom = head.titleFrom;
  }
  head.field.label = `${title} · 1`;
}

/** What the file itself names a field by, best first: its own caption, its tooltip, its name; and how good that is. */
function ownTitle(w: FormWidget, part = false): { text: string; from: TitleFrom } {
  if (w.caption?.trim()) return { text: w.caption.trim(), from: 'caption' };
  const tip = tooltipWords(w.label);
  if (tip && !(part && namesPart(tip))) return { text: tip, from: 'tooltip' };
  const name = nameWords(w.name);
  if (name && !(part && namesPart(name.text))) return { text: name.text, from: name.weak ? 'weak' : 'name' };
  return { text: '', from: 'none' };
}

/** A field's own printed caption and section (src/engine/widgetCaptions.ts), which a step of it shows. */
function ownWords(w: FormWidget): Partial<Field> {
  return { ...(w.caption?.trim() && { caption: w.caption.trim() }), ...(w.captionRect && { captionRect: w.captionRect }), ...(w.section?.trim() && { section: w.section.trim() }) };
}

/** The step as a blank. */
function asField(id: string, rect: Rect, w: FormWidget, kind: FieldKind, label: string, extra: Partial<Field> = {}): Field {
  const fontSize = box(w) ? 10 : widgetFontSize(w);
  return {
    id,
    page: w.page,
    rect,
    baseline: rect.y + Math.min(rect.h, fontSize * 1.25) * 0.82,
    fontSize,
    kind,
    label,
    confidence: kind === 'unknown' || kind === 'check' ? 'none' : 'auto',
    source: box(w) ? 'box' : 'cell',
    ...extra,
  };
}

/** A label for a step the file names nothing: what kind of answer it takes, never "Blank". */
function kindWord(kind: FieldKind, fallback: string): string {
  return kind === 'unknown' ? fallback : blankLabel({ kind, label: '' });
}

function textStep(unit: Unit): WidgetStep {
  const w = unit.widgets[0];
  const own = ownTitle(w);
  const id = WIDGET_STEP + w.id;
  return { id, mode: 'text', widgets: unit.widgets, names: [unit.name], field: asField(id, w.rect, w, w.kind, own.text || kindWord(w.kind, 'Text'), ownWords(w)), titleFrom: own.from };
}

function partsStep(chunk: Unit[]): WidgetStep {
  const parts = chunk.map((u) => u.widgets[0]);
  const lengths = parts.map((w) => w.maxLength!);
  const pattern = partPattern(lengths)!;
  const w = parts[0];
  const kind = w.kind !== 'unknown' ? w.kind : pattern.kind;
  const own = ownTitle(w, true);
  const id = WIDGET_STEP + w.id;
  const field = asField(id, union(parts.map((p) => p.rect)), w, kind, own.text || kindWord(kind, 'Text'), { ...ownWords(w), ...(pattern.hint && { dateHint: pattern.hint }) });
  return { id, mode: 'parts', widgets: parts, names: chunk.map((u) => u.name), lengths, joiner: pattern.joiner, field, titleFrom: own.from };
}

/** Words the same for every box of a group ("Sex" on each radio button): the question, not an option. */
function sharedTip(widgets: readonly FormWidget[]): string {
  const tips = new Set(widgets.map((w) => w.label.trim()));
  return tips.size === 1 ? tooltipWords([...tips][0]) : '';
}

/** A choice's title from the file: the question its boxes sit under, the tooltip they share, else the group's name. */
function choiceTitle(widgets: readonly FormWidget[], name: string): { text: string; from: TitleFrom } {
  const section = widgets[0].section?.trim();
  if (section) return { text: section, from: 'caption' };
  const tip = sharedTip(widgets);
  if (tip) return { text: tip, from: 'tooltip' };
  const words = nameWords(name);
  return words ? { text: words.text, from: words.weak ? 'weak' : 'name' } : { text: '', from: 'none' };
}

/** A choice step: its boxes' area on their first page as its place (a list, the list's box); its question as its title. */
function choiceStep(id: string, widgets: FormWidget[], options: WidgetOption[], title: { text: string; from: TitleFrom }, extra: Partial<WidgetStep>): WidgetStep {
  const first = widgets[0];
  const list = first.type === 'select';
  // A box's own caption names its option, not the question, so a step of boxes keeps none of it.
  const field = asField(id, union(widgets.filter((w) => w.page === first.page).map((w) => w.rect)), first, list ? 'unknown' : 'check', title.text || (extra.multi ? 'Check any' : 'Choose one'), list ? ownWords(first) : {});
  orderRects.set(field, first.rect);
  return { id, mode: 'choice', widgets, names: [...new Set(options.map((o) => o.name))], options, field, titleFrom: title.from, ...extra };
}

/** A radio group, or boxes of one name standing for different answers: one option per answer. */
function pickStep(unit: Unit): WidgetStep {
  const values: string[] = [];
  const of = new Map<string, FormWidget[]>();
  for (const w of unit.widgets) {
    const v = w.exportValue ?? '';
    if (!of.has(v)) values.push(v);
    (of.get(v) ?? of.set(v, []).get(v)!).push(w);
  }
  const options = values.map((value) => {
    const boxes = of.get(value)!;
    return { value, name: unit.name, label: boxes[0].caption?.trim() || valueWords(value, true), tip: tooltipWords(boxes[0].label), widgets: boxes };
  });
  // Tooltips that differ name the options, not the question.
  if (!sharedTip(unit.widgets)) for (const o of options) if (!o.label) o.label = o.tip;
  return choiceStep(WIDGET_STEP + unit.widgets[0].id, unit.widgets, options, choiceTitle(unit.widgets, unit.name), {});
}

/** Sibling boxes, each a field of its own: one option per box, any number of them ticked unless the page says one. */
function siblingStep(family: Unit[]): WidgetStep {
  const widgets = family.flatMap((u) => u.widgets).sort(readingOrder);
  const options = family
    .map((u) => {
      const w = u.widgets[0];
      return { value: boxValue(w, true), name: u.name, label: w.caption?.trim() || valueWords(w.exportValue ?? ''), tip: tooltipWords(w.label), widgets: u.widgets };
    })
    .sort((a, b) => readingOrder(a.widgets[0], b.widgets[0]));
  if (!sharedTip(widgets)) for (const o of options) if (!o.label) o.label = o.tip;
  return choiceStep(WIDGET_STEP + widgets[0].id, widgets, options, choiceTitle(widgets, baseName(family[0].name)), { multi: true, siblings: true });
}

function listStep(unit: Unit): WidgetStep {
  const w = unit.widgets[0];
  const options = (w.options ?? []).filter((o) => o.value !== '' || o.label.trim()).map((o) => ({ value: o.value, name: unit.name, label: o.label.trim() || o.value, tip: '', widgets: unit.widgets }));
  return choiceStep(WIDGET_STEP + w.id, unit.widgets, options, ownTitle(w), { list: true, multi: !!w.multiple });
}

function checkStep(unit: Unit): WidgetStep {
  const w = unit.widgets[0];
  const own = ownTitle(w);
  const id = WIDGET_STEP + w.id;
  return { id, mode: 'check', widgets: unit.widgets, names: [unit.name], field: asField(id, w.rect, w, 'check', own.text || 'Check', ownWords(w)), titleFrom: own.from };
}

function signStep(unit: Unit): WidgetStep {
  const w = unit.widgets[0];
  const own = ownTitle(w);
  const id = WIDGET_STEP + w.id;
  const kind: FieldKind = w.kind === 'initials' ? 'initials' : 'signature';
  // A name of one word ("Sig", "Signature1") says no more than the kind does; "Applicant signature" says whose.
  const named = own.from === 'caption' || own.from === 'tooltip' || (own.from === 'name' && own.text.includes(' '));
  // Ink sits on the box's lower edge, as on a signature line.
  const field = asField(id, w.rect, w, kind, named ? own.text : blankLabel({ kind, label: '' }), { ...ownWords(w), baseline: w.rect.y + w.rect.h * 0.85 });
  return { id, mode: 'sign', widgets: unit.widgets, names: [unit.name], field, titleFrom: named ? own.from : 'none' };
}
