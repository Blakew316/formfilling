/**
 * Step by step: which blanks the guided fill asks for, in what order, what each step is titled and starts
 * with, and the keyboard it wants. Pure, so all of it is tested without a browser; src/ui/Guide.tsx shows the
 * steps, src/ui/useAnswer.ts writes the answers and src/ui/guideStage.ts frames each blank on the page.
 *
 * The steps are the person's own blanks still empty: not the other party's, not written on in the PDF
 * itself, not under a whiteout or redaction and not skipped, page by page, top to bottom, left to right
 * (the order Tab takes, src/ui/tabOrder.ts). They are worked out again from the document after every
 * answer, so a blank an answer was copied into (one that repeats it) is never asked for.
 */
import { blankValueFor, type SavedMore } from '../engine/autofill';
import { blankLabel, covered, coverBoxes, filledIds } from '../engine/blanks';
import { calmCaps } from '../engine/classify';
import { upperFirst } from '../engine/rowText';
import type { Profile } from '../engine/profile';
import type { Field, FormWidget, Item, TextItem } from '../engine/types';
import { textsForField } from './fill';
import type { FormatContext } from './format';
import { readingOrder } from './tabOrder';
import { openWidgetSteps } from './widgetAnswers';
import { isWidgetStep, orderSpot } from './widgetSteps';

export interface StepInput {
  fields: readonly Field[];
  items: readonly Item[];
  /** Blanks the person chose to leave empty. */
  skipped?: readonly string[];
  /** True for a blank that belongs to the other party. */
  isOthers: (field: Field) => boolean;
  /** A second pass over these blanks only (Go through skipped): skipped or not, as long as they are still empty. */
  only?: ReadonlySet<string>;
  /** The PDF's own form fields: their steps (src/ui/widgetSteps.ts) join the printed blanks' in reading order. */
  widgets?: readonly FormWidget[];
  /** What the form fields hold (Content.formValues): a field holding an answer is not asked for. */
  formValues?: Readonly<Record<string, string>>;
  /** A signed document: its signature fields are not asked for. */
  sealed?: boolean;
}

/**
 * The blanks Step by step asks for, in reading order. Checkboxes, signatures and initials are steps too. A
 * printed Yes / No pair is one question (yesNoPartner): asked at its first box, and not at all once either
 * box is ticked. The PDF's own form fields still empty are steps among them, each as a blank where it sits.
 */
export function guideSteps({ fields, items, skipped, isOthers, only, widgets, formValues, sealed }: StepInput): Field[] {
  const filled = filledIds(items);
  const skip = new Set(skipped);
  const boxes = coverBoxes(items);
  const out = fields.filter((f) => (only ? only.has(f.id) : !skip.has(f.id)) && !f.filled && !filled.has(f.id) && !covered(f, boxes) && !isOthers(f));
  const asked = new Set(out);
  const own = widgets?.length ? openWidgetSteps({ widgets, formValues: formValues ?? {}, items, skipped, only, sealed, fields }).map((s) => s.field) : [];
  return out
    .filter((f) => {
      const other = f.kind === 'check' ? yesNoPartner(f, fields) : null;
      return !other || (!filled.has(other.id) && !(asked.has(other) && readingOrder(other, f) < 0));
    })
    .concat(own)
    .sort((a, b) => readingOrder(orderSpot(a), orderSpot(b)));
}

/** "yes" or "no" for a checkbox printed beside that word (or its letter, Y or N); null for any other. */
export function answerWord(field: Pick<Field, 'kind' | 'label'>): 'yes' | 'no' | null {
  if (field.kind !== 'check') return null;
  const word = field.label.trim().toLowerCase();
  return word === 'yes' || word === 'y' ? 'yes' : word === 'no' || word === 'n' ? 'no' : null;
}

/** How far apart, in points, the two boxes of a Yes / No pair can be along their line ("[_____] YES  [_____] NO"). */
const PAIR_GAP = 100;

/** The checkbox nearest along the same printed line, within PAIR_GAP. */
function nearestOnLine(field: Field, fields: readonly Field[]): Field | null {
  let best: Field | null = null;
  let gap = PAIR_GAP;
  for (const f of fields) {
    if (f === field || f.kind !== 'check' || f.page !== field.page || Math.abs(f.baseline - field.baseline) > 3 || isWidgetStep(f.id)) continue;
    const d = Math.abs(f.rect.x - field.rect.x);
    if (d <= gap) [best, gap] = [f, d];
  }
  return best;
}

/**
 * The other box of a printed Yes / No pair: the checkbox beside the other word, nearest on the same line,
 * with this one as its own nearest. Null for a checkbox alone or one of a list of options.
 */
export function yesNoPartner(field: Field, fields: readonly Field[]): Field | null {
  const word = answerWord(field);
  // A form field's own boxes are paired by the form itself (src/ui/widgetSteps.ts).
  if (!word || isWidgetStep(field.id)) return null;
  const other = nearestOnLine(field, fields);
  const theirs = other && answerWord(other);
  return other && theirs && theirs !== word && nearestOnLine(other, fields) === field ? other : null;
}

/**
 * The blanks skipped before (here or in the check before export) and still empty, for a guide opened
 * when nothing else is left. Not checkboxes: leaving one empty is an answer.
 */
export function skippedSteps({ skipped, ...input }: Omit<StepInput, 'only'>): Field[] {
  return guideSteps({ ...input, only: new Set(skipped) }).filter((f) => f.kind !== 'check');
}

/** Blanks that take typed text; ticks, signatures and initials are answered with a button. */
export const isTyped = (kind: Field['kind']) => kind !== 'check' && kind !== 'signature' && kind !== 'initials';

/** Where the guide stands: the blank shown (null once every step is done), and "position of total". */
export interface GuideSpot {
  id: string | null;
  position: number;
  total: number;
}

/**
 * The step shown. `done` holds the blanks answered or skipped in this pass, in the order they were;
 * `ahead` the blanks still to ask for (the steps not in `done`). `at` below done.length is a step gone
 * back to; at done.length it is the first blank ahead, or the end when none is left.
 */
export function guideSpot(ahead: readonly string[], done: readonly string[], at: number): GuideSpot {
  const i = Math.max(0, Math.min(at, done.length));
  const id = i < done.length ? done[i] : (ahead[0] ?? null);
  return { id, position: i + 1, total: done.length + ahead.length };
}

/**
 * The blanks ahead, from the blank at `from` on: a blank tapped on the page is asked for next, the ones after it
 * follow in reading order, and the ones before it come round at the end of the pass. `ahead` is in reading order.
 */
export function aheadFrom<T extends Pick<Field, 'id' | 'page' | 'rect'>>(ahead: readonly T[], from: Pick<Field, 'id' | 'page' | 'rect'> | null | undefined): T[] {
  const i = from ? ahead.findIndex((f) => readingOrder(orderSpot(f), orderSpot(from)) >= 0) : -1;
  return i <= 0 ? [...ahead] : [...ahead.slice(i), ...ahead.slice(0, i)];
}

/** The name a step shows: the printed caption, or what kind of blank it is (the name the check before export uses). */
export function stepLabel(field: Pick<Field, 'kind' | 'label'>): string {
  return blankLabel(field);
}

/**
 * The title a step shows: the printed caption whole, else the short label, else the words it answers (its
 * section: "Notified" for a write-in choice), and only then the kind of blank, so a blank named by printed
 * words never reads "Blank". When another blank has the same title, the section each sits under tells them
 * apart ("Name · Co-applicant 2", "If yes, explain · line 2"); a blank captioned only "to" or "on" always
 * says what it goes on from ("To · Employed from"), and a Yes or No box reads as the question it answers
 * ("Pet 1 · Neutered? · Yes"). Words printed in capitals read in sentence case, a caption printed as a
 * short form ("Attn") is spelled out, and "Signed/Applicant" reads "Applicant signature".
 */
export function stepTitle(field: Field, fields: readonly Field[]): string {
  const own = ownName(field);
  const whole = wholeSection(field, fields);
  const section = whole && calmSection(whole);
  if (!section || own.toLowerCase() === section.toLowerCase()) return own;
  const word = answerWord(field);
  if (word) return `${upperFirst(section)} · ${word === 'yes' ? 'Yes' : 'No'}`;
  return JOINER.test(own) || fields.some((o) => o !== field && ownName(o) === own) ? `${own} · ${section}` : own;
}

/**
 * The words a blank is named by before its section: its printed caption (a choice set in a sentence with the
 * words the sentence goes on with: "Has not viewed the Property"), else for a blank with no label of its own, or
 * a checkbox with no words of its own, what it answers (its section), else its label.
 */
export function ownName(f: Field): string {
  const caption = f.caption?.trim();
  const bare = (!f.label.trim() || (f.kind === 'check' && !caption && !answerWord(f))) && f.kind !== 'signature' && f.kind !== 'initials';
  const named = caption ? (f.kind === 'check' && f.rest ? `${caption} ${f.rest}` : caption) : (bare && f.section?.trim()) || stepLabel(f);
  return spelled(calmCaps(upperFirst(named)));
}

/** How far above a question the lead-in it finishes may be printed, in points: the rows of a list under it. */
const LEAD_IN = 160;
/** How far above, in points, a sentence carried onto the question's line may end: the line just over it. */
const CARRIED = 24;

/** A question printed as the end of a sentence begun above it: "been evicted?" under "Has Applicant ever:". */
const tail = (part: string) => /^[a-z]/.test(part) && /\?$/.test(part);

/**
 * A blank's section, with a question printed as the end of a sentence begun on a line above read whole: "been
 * evicted?" under "Has Applicant ever:" is "Has Applicant ever been evicted?", past the other questions of that
 * list; "the military person's stay to one year or less?" under "If yes, is the military person serving under
 * orders limiting" is the two lines together. Any other section as it is.
 */
export function wholeSection(field: Pick<Field, 'page' | 'baseline' | 'section'>, fields: readonly Field[]): string {
  const section = field.section?.trim() ?? '';
  const parts = section.split(' · ');
  const last = parts[parts.length - 1];
  if (!tail(last)) return section;
  const above = fields
    .filter((f) => f.page === field.page && f.section?.trim() && f.baseline < field.baseline - 3 && field.baseline - f.baseline <= LEAD_IN)
    .sort((a, b) => b.baseline - a.baseline);
  let list = false;
  for (const f of above) {
    const lead = f.section!.trim().split(' · ').pop()!.trim();
    if (lead === last || tail(lead)) {
      list = true;
      continue;
    }
    const whole = /:$/.test(lead)
      ? `${lead.replace(/:$/, '')} ${last}`
      : !list && !/[.?!;]$/.test(lead) && field.baseline - f.baseline <= CARRIED
        ? `${lead} ${last}`
        : '';
    return whole ? [...parts.slice(0, -1), whole].join(' · ') : section;
  }
  return section;
}

/**
 * A section built of parts ("Pet 1 · Neutered? · PET AUTHORIZATION"), each part in sentence case on its own,
 * so one part printed in capitals does not shout beside the others.
 */
export function calmSection(section: string): string {
  return section
    .split(' · ')
    .map((part) => calmCaps(part.trim()))
    .join(' · ');
}

/** Captions that only join a blank to the one before it ("from ___ to ___"). */
const JOINER = /^(?:to|on|at|from|through|thru|until|and)$/i;

/** Short forms a caption may be printed as, spelled out for the title. */
const SPELLED: Record<string, string> = { attn: 'Attention', tel: 'Telephone' };

/**
 * A caption that is only a short form ("Attn:"), spelled out; a signing word paired with whose hand it is
 * ("Signed/Applicant") read as one ("Applicant signature"); any other as printed.
 */
function spelled(caption: string): string {
  const who = /^(?:signed|signature|sign)\s*\/\s*([A-Za-z' -]+)$|^([A-Za-z' -]+?)\s*\/\s*(?:signed|signature|sign)$/i.exec(caption);
  if (who) return `${upperFirst((who[1] ?? who[2]).trim())} signature`;
  return SPELLED[caption.toLowerCase().replace(/[.:]+$/, '')] ?? caption;
}

/** The answer already on a blank, if one is typed there. */
export function answerOn(field: Pick<Field, 'id'>, items: readonly Item[]): TextItem | undefined {
  return items.find((it): it is TextItem => it.type === 'text' && it.fieldId === field.id);
}

/**
 * What a typed step's box starts with: the answer already on the blank, so going back shows it; otherwise
 * what Auto-fill and one-click filling write there (blankValueFor, worded for this blank: a state code
 * where the name will not fit, a date in the document's style, as numbers where written out it is too
 * long for the blank), so Next accepts it.
 */
export function prefill(field: Field, items: readonly Item[], profile: Profile, today: Date, ctx: FormatContext = {}, more: SavedMore = {}): string {
  const typed = answerOn(field, items);
  if (typed) return typed.text;
  const value = blankValueFor(field, profile, today, more);
  return value ? textsForField(field, value, ctx)[0].text : '';
}

export interface Keyboard {
  inputMode: 'text' | 'tel' | 'email' | 'numeric' | 'decimal';
  /** The browser's autofill token; off for blanks about someone else (a landlord's phone is not the person's). */
  autoComplete: string;
  autoCapitalize: 'none' | 'words' | 'characters' | 'sentences';
  autoCorrect: 'on' | 'off';
}

const AUTOCOMPLETE: Partial<Record<Field['kind'], string>> = {
  fullName: 'name',
  firstName: 'given-name',
  lastName: 'family-name',
  middleInitial: 'additional-name',
  company: 'organization',
  title: 'organization-title',
  email: 'email',
  phone: 'tel',
  street: 'address-line1',
  city: 'address-level2',
  state: 'address-level1',
  zip: 'postal-code',
  address: 'street-address',
};

const WORDS = new Set<Field['kind']>(['fullName', 'firstName', 'lastName', 'company', 'title', 'street', 'city', 'state', 'address', 'cityStateZip']);

/**
 * The keyboard a blank wants on a phone. Detected kinds decide it; a blank of no known kind goes by its
 * caption ("Work Phone", "Monthly Rent", "ZIP") and by a printed phone template, with autofill off.
 */
export function keyboardFor(field: Pick<Field, 'kind' | 'label' | 'marks' | 'slots'> & Partial<Pick<Field, 'confidence'>>): Keyboard {
  const kind = field.kind;
  // A landlord's phone or a previous address is not the person's: the browser's autofill stays off.
  const auto = field.confidence === 'none' ? 'off' : (AUTOCOMPLETE[kind] ?? 'off');
  if (kind === 'email') return { inputMode: 'email', autoComplete: auto, autoCapitalize: 'none', autoCorrect: 'off' };
  if (kind === 'phone') return { inputMode: 'tel', autoComplete: auto, autoCapitalize: 'none', autoCorrect: 'off' };
  if (kind === 'zip') return { inputMode: 'numeric', autoComplete: auto, autoCapitalize: 'none', autoCorrect: 'off' };
  // Typed as digits only when a printed template ("/   /") takes them; otherwise slashes or a month name are needed.
  if (kind === 'date') return { inputMode: field.slots?.length ? 'numeric' : 'text', autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off' };
  if (kind === 'middleInitial') return { inputMode: 'text', autoComplete: auto, autoCapitalize: 'characters', autoCorrect: 'off' };
  if (kind === 'ssn' || kind === 'number') return { inputMode: 'numeric', autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off' };
  if (kind === 'money') return { inputMode: 'decimal', autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off' };
  if (kind === 'license') return { inputMode: 'text', autoComplete: 'off', autoCapitalize: 'characters', autoCorrect: 'off' };
  if (kind !== 'unknown') return { inputMode: 'text', autoComplete: auto, autoCapitalize: WORDS.has(kind) ? 'words' : 'sentences', autoCorrect: 'off' };
  const label = field.label.toLowerCase();
  const plain = (inputMode: Keyboard['inputMode']): Keyboard => ({ inputMode, autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off' });
  if (/e-?mail/.test(label)) return plain('email');
  if (/phone|\bfax\b|\btel\b|mobile|\bcell\b/.test(label) || field.marks?.includes('(')) return plain('tel');
  if (/\bzip\b|postal|\bssn\b|social security|\byear\b/.test(label)) return plain('numeric');
  if (/\brent\b|salary|income|amount|deposit|price|wage|\bfee\b|\$/.test(label)) return plain('decimal');
  return { inputMode: 'text', autoComplete: 'off', autoCapitalize: 'sentences', autoCorrect: 'on' };
}
