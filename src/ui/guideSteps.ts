/**
 * Step by step: which blanks the guided fill asks for, in what order, what each step starts with, the
 * keyboard it wants, and how much of the page its close-up shows. Pure, so all of it is tested without a
 * browser; src/ui/Guide.tsx shows the steps and src/ui/Workspace.tsx writes the answers.
 *
 * The steps are the person's own blanks still empty: not the other party's, not written on in the PDF
 * itself, not under a whiteout or redaction and not skipped, page by page, top to bottom, left to right
 * (the order Tab takes, src/ui/tabOrder.ts). They are worked out again from the document after every
 * answer, so a blank an answer was copied into (one that repeats it) is never asked for.
 */
import { blankValueFor } from '../engine/autofill';
import { blankLabel, covered, coverBoxes, filledIds } from '../engine/blanks';
import { calmCaps } from '../engine/classify';
import { upperFirst } from '../engine/rowText';
import type { Profile } from '../engine/profile';
import type { Field, Item, Rect, TextItem } from '../engine/types';
import { textsForField } from './fill';
import type { FormatContext } from './format';
import { readingOrder } from './tabOrder';

export interface StepInput {
  fields: readonly Field[];
  items: readonly Item[];
  /** Blanks the person chose to leave empty. */
  skipped?: readonly string[];
  /** True for a blank that belongs to the other party. */
  isOthers: (field: Field) => boolean;
  /** A second pass over these blanks only (Go through skipped): skipped or not, as long as they are still empty. */
  only?: ReadonlySet<string>;
}

/**
 * The blanks Step by step asks for, in reading order. Checkboxes, signatures and initials are steps too. A
 * printed Yes / No pair is one question (yesNoPartner): asked at its first box, and not at all once either
 * box is ticked.
 */
export function guideSteps({ fields, items, skipped, isOthers, only }: StepInput): Field[] {
  const filled = filledIds(items);
  const skip = new Set(skipped);
  const boxes = coverBoxes(items);
  const out = fields.filter((f) => (only ? only.has(f.id) : !skip.has(f.id)) && !f.filled && !filled.has(f.id) && !covered(f, boxes) && !isOthers(f));
  const asked = new Set(out);
  return out
    .filter((f) => {
      const other = f.kind === 'check' ? yesNoPartner(f, fields) : null;
      return !other || (!filled.has(other.id) && !(asked.has(other) && readingOrder(other, f) < 0));
    })
    .sort((a, b) => readingOrder(a, b));
}

/** "yes" or "no" for a checkbox printed beside that word (or its letter, Y or N); null for any other. */
export function answerWord(field: Pick<Field, 'kind' | 'label'>): 'yes' | 'no' | null {
  if (field.kind !== 'check') return null;
  const word = field.label.trim().toLowerCase();
  return word === 'yes' || word === 'y' ? 'yes' : word === 'no' || word === 'n' ? 'no' : null;
}

/** How far apart, in points, the two boxes of a Yes / No pair can be along their line. */
const PAIR_GAP = 90;

/** The checkbox nearest along the same printed line, within PAIR_GAP. */
function nearestOnLine(field: Field, fields: readonly Field[]): Field | null {
  let best: Field | null = null;
  let gap = PAIR_GAP;
  for (const f of fields) {
    if (f === field || f.kind !== 'check' || f.page !== field.page || Math.abs(f.baseline - field.baseline) > 3) continue;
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
  if (!word) return null;
  const other = nearestOnLine(field, fields);
  const theirs = other && answerWord(other);
  return other && theirs && theirs !== word && nearestOnLine(other, fields) === field ? other : null;
}

/**
 * The blanks skipped before (here or in the check before export) and still empty, for a guide opened
 * when nothing else is left. Not checkboxes: leaving one empty is an answer.
 */
export function skippedSteps({ fields, items, skipped, isOthers }: Omit<StepInput, 'only'>): Field[] {
  return guideSteps({ fields, items, isOthers, only: new Set(skipped) }).filter((f) => f.kind !== 'check');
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
  const bare = (f: Field) => !f.label.trim() && f.kind !== 'signature' && f.kind !== 'initials';
  const name = (f: Field) => spelled(calmCaps(upperFirst(f.caption?.trim() || (bare(f) && f.section?.trim()) || stepLabel(f))));
  const own = name(field);
  const section = field.section?.trim() && calmSection(field.section.trim());
  if (!section || own.toLowerCase() === section.toLowerCase()) return own;
  const word = answerWord(field);
  if (word) return `${upperFirst(section)} · ${word === 'yes' ? 'Yes' : 'No'}`;
  return JOINER.test(own) || fields.some((o) => o !== field && name(o) === own) ? `${own} · ${section}` : own;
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
export function prefill(field: Field, items: readonly Item[], profile: Profile, today: Date, ctx: FormatContext = {}): string {
  const typed = answerOn(field, items);
  if (typed) return typed.text;
  const value = blankValueFor(field, profile, today);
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

/** Room kept round a blank in its close-up, in points: its caption sits above it in a cell, or to its left on a line. */
const PAD = { top: 16, right: 14, bottom: 8, left: 14, leftOfLine: 72 };
/** Most a close-up magnifies, in CSS pixels per point. */
export const MAX_CROP_SCALE = 4;
/** A checkbox's close-up magnifies less, so the question printed beside it shows too. */
export const MAX_CHECK_SCALE = 2.5;
/** Printed text in a close-up shows at least this tall, in CSS pixels, even when the blank is too wide to show whole. */
const READABLE_PX = 14;

/**
 * The part of the page a step's close-up shows, and its scale in CSS pixels per point, for a box `box`
 * CSS pixels in size: the blank with room for its caption, as large as fits (up to MAX_CROP_SCALE, or
 * MAX_CHECK_SCALE for a checkbox).
 * A blank too wide to show whole at a readable size shows from its left, where its caption is and
 * typing starts. Kept on the page.
 */
export function cropRegion(
  field: Pick<Field, 'kind' | 'rect' | 'source' | 'fontSize'>,
  page: { width: number; height: number },
  box: { w: number; h: number },
): { region: Rect; scale: number } {
  const r = field.rect;
  const left = field.source === 'underscore' || field.source === 'line' || field.source === 'label' ? PAD.leftOfLine : PAD.left;
  const x0 = Math.max(0, r.x - left);
  const y0 = Math.max(0, r.y - PAD.top);
  const need = { x: x0, y: y0, w: Math.min(page.width, r.x + r.w + PAD.right) - x0, h: Math.min(page.height, r.y + r.h + PAD.bottom) - y0 };
  const fit = Math.min(box.w / Math.max(1, need.w), box.h / Math.max(1, need.h));
  const floor = READABLE_PX / Math.max(6, field.fontSize || 10);
  const scale = Math.min(field.kind === 'check' ? MAX_CHECK_SCALE : MAX_CROP_SCALE, Math.max(fit, floor));
  const w = Math.min(page.width, box.w / scale);
  const h = Math.min(page.height, box.h / scale);
  // Centred on what it needs to show; from the left (and top) when that is wider (or taller) than the box.
  const x = w >= need.w ? need.x + need.w / 2 - w / 2 : need.x;
  const y = h >= need.h ? need.y + need.h / 2 - h / 2 : need.y;
  const clamp = (v: number, size: number, max: number) => Math.min(Math.max(0, v), Math.max(0, max - size));
  return { region: { x: clamp(x, w, page.width), y: clamp(y, h, page.height), w, h }, scale };
}
