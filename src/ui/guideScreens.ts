/**
 * Step by step on the whole screen (src/ui/Guide.tsx, full): the blanks of a pass on screens, each a part of
 * the form with its blanks listed together, so a form is filled a section at a time rather than one blank per
 * screen. A card is the blanks under one heading ("Applicant’s Current Address", "Pet 1"), led by the blank
 * that names it when there is one; blanks under no heading, or under one only that blank has, share a card
 * without one; printed Yes / No questions in a row share one ("Questions"). Cards fill a screen in order up to
 * a number of rows, a screen keeps to one page, and numbered blocks ("Person 1", "Person 2") stay together.
 */
import { blankLabel } from '../engine/blanks';
import { upperFirst } from '../engine/rowText';
import type { Field } from '../engine/types';
import { answerWord, calmSection, ownName, stepTitle, wholeSection, yesNoPartner } from './guideSteps';

export interface GuideCard {
  /** The part of the form its blanks sit under; empty for blanks under none. */
  heading: string;
  ids: string[];
}

export interface GuideScreen {
  title: string;
  /** The page its first blank is on. */
  page: number;
  cards: GuideCard[];
}

/** Rows a screen holds before the next card starts another. */
export const SCREEN_ROWS = 12;

const QUESTIONS = 'Questions';
/** A section that only numbers the lines of one caption ("line 2"): no heading of its own. */
const LINE = /^line \d+$/i;
/** A numbered block ("Pet 2"): its name and number. */
const NUMBERED = /^(.*\S)\s+(\d+)$/;

const key = (s: string) => s.trim().toLowerCase();

/**
 * The parts of the heading a blank sits under, outermost or innermost first as printed, without line numbers; a
 * question finished on its line from a lead-in above, whole.
 */
function partsOf(field: Field, fields: readonly Field[]): string[] {
  const section = wholeSection(field, fields);
  if (!section) return [];
  return calmSection(section)
    .split(' · ')
    .map((p) => p.trim())
    .filter((p) => p && !LINE.test(p));
}

/** A printed Yes / No question, asked once under its first box. */
const isQuestion = (field: Field, fields: readonly Field[]) => field.kind === 'check' && !!answerWord(field) && !!yesNoPartner(field, fields);

/** The printed Yes / No question asked on a blank's line: the Explanation blank beside its boxes is answered with it. */
const questionOn = (field: Field, fields: readonly Field[]) =>
  field.kind === 'check'
    ? undefined
    : fields.find((o) => o.kind === 'check' && o.page === field.page && Math.abs(o.baseline - field.baseline) <= 3 && o.section?.trim() === field.section?.trim() && isQuestion(o, fields));

/**
 * The headings a blank shares a card by: its section's parts; a question's block, or Questions (the blank beside a
 * question's boxes, the question's); a choice's own name too.
 */
function tokensOf(field: Field, fields: readonly Field[]): string[] {
  const asked = questionOn(field, fields);
  if (asked) return tokensOf(asked, fields);
  const parts = partsOf(field, fields);
  if (isQuestion(field, fields)) return parts.length > 1 ? parts.slice(0, -1) : [QUESTIONS];
  if (field.kind === 'check' && parts.length) return [...parts, upperFirst((field.caption ?? field.label).trim())].filter(Boolean);
  return parts;
}

interface Card {
  ids: string[];
  /** Pages of its first and last blank. */
  first: number;
  last: number;
  /** Every heading its blanks share it by, with how many name each (for its heading), by key. */
  seen: Map<string, { text: string; count: number }>;
  /** Blanks under no heading. */
  loose: boolean;
  /** Led by the blank that names it (that blank's name is its heading). */
  lead?: string;
}

function newCard(field: Field, tokens: string[], lead?: string): Card {
  const card: Card = { ids: [], first: field.page, last: field.page, seen: new Map(), loose: !tokens.length && !lead, lead };
  add(card, field, tokens);
  return card;
}

function add(card: Card, field: Field, tokens: string[]) {
  card.ids.push(field.id);
  card.last = field.page;
  for (const t of tokens) {
    const had = card.seen.get(key(t));
    card.seen.set(key(t), { text: had?.text ?? t, count: (had?.count ?? 0) + 1 });
  }
}

const shares = (card: Card | undefined, tokens: string[]) => !!card && !card.loose && tokens.some((t) => card.seen.has(key(t)));

function headingOf(card: Card): string {
  if (card.loose) return '';
  if (card.lead) return card.lead;
  let best = { text: '', count: 0 };
  for (const v of card.seen.values()) if (v.count > best.count) best = v;
  return upperFirst(best.text);
}

/** The blanks of a pass, in order, as cards of blanks under one heading. */
function cardsOf(steps: readonly Field[], fields: readonly Field[]): Card[] {
  const out: Card[] = [];
  const all = steps.map((f) => tokensOf(f, fields));
  // A blank between two questions of one run on its page (the Explanation line beside "Has Applicant ever:") stays in the run.
  steps.forEach((f, i) => {
    const [a, b] = [steps[i - 1], steps[i + 1]];
    if (f.kind === 'check' || !a || !b || a.page !== f.page || b.page !== f.page || !isQuestion(b, fields)) return;
    if (all[i - 1].some((t) => all[i + 1].some((u) => key(t) === key(u)))) all[i] = all[i + 1];
  });
  steps.forEach((field, i) => {
    const tokens = all[i];
    const last = out[out.length - 1];
    if (!tokens.length) {
      // A blank named as the next one's heading ("Applicant’s Current Address" before "Apt. No.") leads its card.
      const own = upperFirst((field.caption ?? field.label).trim());
      const next = steps[i + 1];
      if (own && next && partsOf(next, fields).some((p) => key(p) === key(own))) {
        out.push(newCard(field, [own], own));
        return;
      }
      if (last?.loose && last.last === field.page) add(last, field, []);
      else out.push(newCard(field, []));
      return;
    }
    if (shares(last, tokens)) return add(last, field, tokens);
    // A part of the form carried over a page, past the one blank at the top of the next (its running header).
    const before = out[out.length - 2];
    if (last?.loose && last.ids.length === 1 && shares(before, tokens)) return add(before, field, tokens);
    out.push(newCard(field, tokens));
  });
  return out;
}

/** "Pet" for "Pet 2", else null. */
const blockOf = (heading: string) => NUMBERED.exec(heading)?.[1] ?? null;

/**
 * A card of one blank under a heading only it has, or led by its name with under three blanks, joins the blanks
 * under none around it (a numbered block beside others of its kind keeps its own, even of one blank); those then
 * share one card per page.
 */
function settled(cards: Card[]): { heading: string; card: Card }[] {
  const out: { heading: string; card: Card }[] = [];
  const headings = cards.map(headingOf);
  cards.forEach((card, i) => {
    const heading = headings[i];
    const block = blockOf(heading);
    const run = !!block && (blockOf(headings[i - 1] ?? '') === block || blockOf(headings[i + 1] ?? '') === block);
    const loose = card.loose || (!run && (card.ids.length === 1 || (!!card.lead && card.ids.length < 3)));
    const last = out[out.length - 1];
    if (loose && last && !last.heading && last.card.last === card.first) {
      last.card.ids.push(...card.ids);
      last.card.last = card.last;
    } else out.push({ heading: loose ? '' : heading, card: { ...card, ids: [...card.ids] } });
  });
  return out;
}

type Unit = { heading: string; card: Card }[];
const rows = (unit: Unit) => unit.reduce((n, c) => n + c.card.ids.length, 0);

/** Whole blocks of a numbered run, as many as fit in `max` rows each time. */
function chunks(unit: Unit, max: number): Unit[] {
  const out: Unit[] = [];
  for (const c of unit) {
    const last = out[out.length - 1];
    if (last && rows(last) + c.card.ids.length <= max) last.push(c);
    else out.push([c]);
  }
  return out;
}

/** A screen's title: the heading over most of its rows (a numbered run as "Person 1–4") when that is a third of them or more, else its page. */
function titleOf(unit: Unit): string {
  let best = { text: '', count: 0 };
  for (let i = 0; i < unit.length; ) {
    const block = blockOf(unit[i].heading);
    let j = i + 1;
    while (block && j < unit.length && blockOf(unit[j].heading) === block) j++;
    const run = unit.slice(i, j);
    const text = run.length > 1 ? `${block} ${NUMBERED.exec(run[0].heading)![2]}–${NUMBERED.exec(run[run.length - 1].heading)![2]}` : run[0].heading;
    if (text && rows(run) > best.count) best = { text, count: rows(run) };
    i = j;
  }
  return best.text && best.count * 3 >= rows(unit) ? best.text : `Page ${unit[0].card.first + 1}`;
}

/** The blanks of a pass (in order) on screens: cards of blanks under one heading, up to `max` rows a screen. */
export function guideScreens(steps: readonly Field[], fields: readonly Field[], max = SCREEN_ROWS): GuideScreen[] {
  // Numbered blocks in a row are one unit, kept on one screen when they fit and split between whole blocks when not.
  const units: Unit[] = [];
  for (const c of settled(cardsOf(steps, fields))) {
    const last = units[units.length - 1];
    const block = blockOf(c.heading);
    if (block && last && blockOf(last[0].heading) === block) last.push(c);
    else units.push([c]);
  }
  const screens: Unit[] = [];
  for (const unit of units) {
    const long = rows(unit) > max;
    for (const piece of long ? chunks(unit, max) : [unit]) {
      const last = screens[screens.length - 1];
      const end = last?.[last.length - 1].card.last;
      if (!long && last && end === piece[0].card.first && rows(last) + rows(piece) <= max) last.push(...piece);
      else screens.push([...piece]);
    }
  }
  return screens.map((unit) => ({
    title: titleOf(unit),
    page: unit[0].card.first,
    cards: unit.map((c) => ({ heading: c.heading, ids: c.card.ids })),
  }));
}

/**
 * What a row is called on its card: a Yes / No question by its question, else the blank's name with the parts of
 * its heading the card does not already say ("Day · Phone" under "Applicant’s Current Address"); under no
 * heading, its step title. The blank beside a question's boxes, listed right after it (`prev`), only by its name
 * ("Explanation").
 */
export function rowLabel(field: Field, fields: readonly Field[], heading: string, prev?: Field): string {
  const drop = (parts: string[]) => {
    const seen = new Set([key(heading)]);
    return parts.filter((p) => p && !seen.has(key(p)) && seen.add(key(p))).join(' · ');
  };
  if (isQuestion(field, fields)) {
    const parts = partsOf(field, fields);
    return upperFirst(drop(parts.length ? parts : [stepTitle(field, fields)])) || 'Yes or no';
  }
  if (prev && questionOn(field, fields) === prev) return ownName(field);
  if (!heading) return stepTitle(field, fields);
  return upperFirst(drop([...stepTitle(field, [field]).split(' · '), ...partsOf(field, fields)])) || blankLabel({ kind: field.kind, label: '' });
}
