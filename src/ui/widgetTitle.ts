/**
 * What Step by step calls a fillable PDF's own field (a widget step, src/ui/widgetSteps.ts) once the page's printed
 * words are read: the title, the small line over it, each option's words, whether the print says to check only one,
 * and where on the page the words that name it sit (lit with the field, src/ui/GuideSpot.tsx). The file's own words
 * come first where they are good (a caption, a tooltip, a name made of words); otherwise the words printed round the
 * field (src/ui/printedNames.ts); otherwise what kind of answer it takes. Pure, so all of it is tested on made-up lines.
 */
import type { Rect } from '../engine/types';
import { questionFor, type TextLine } from './guideQuestion';
import type { WidgetStep } from './widgetSteps';
import { checkWhen, columnHead, firstClause, groupQuestion, paragraphLeft, rowLabel, wordsAbove, wordsLeftOf, wordsRightOf, type Printed } from './printedNames';

export interface StepWords {
  /** The title; '' only while the page's words it waits on are read. */
  title: string;
  /** The line over the title: the section the field sits in, the date's shape, a box's printed question. */
  caption: string;
  /** choice: each option's words, in order. */
  options: string[];
  /** choice of sibling boxes: the print says to check only one, so picking one is the answer. */
  one: boolean;
  /** False while the page's words are still being read and the title waits on them. */
  known: boolean;
  /** Where the printed words naming the field sit, when the page names it. */
  rect: Rect | null;
}

/** Titles the file itself gives that printed words do not beat. */
const sure = (step: WidgetStep) => step.titleFrom === 'caption' || step.titleFrom === 'tooltip' || step.titleFrom === 'name';

/** Lines over the title, joined. */
const joined = (...parts: (string | undefined)[]) => parts.filter((p) => p?.trim()).join(' · ');

/**
 * The printed words that name a field typed in or signed: a label right beside it, else the caption over it, else any
 * label left of it. Words beside it set larger than the caption over it are a heading of the column to its left
 * ("Step 1: Enter Personal Information"), not its label. A caption heading a column of rows is numbered "· 1".
 */
function fieldPrinted(step: WidgetStep, lines: readonly TextLine[], others: readonly Rect[]): Printed | null {
  const first = step.widgets[0];
  const left = wordsLeftOf(first.rect, lines, others);
  const above = wordsAbove(step.mode === 'parts' ? step.field.rect : first.rect, lines, others);
  const heading = !!left && !!above && (left.size ?? 0) > (above.size ?? 0) + 1;
  const printed = (left?.strong && !heading ? left : null) ?? above ?? left;
  // The top row of a table whose later rows have no words of their own, so are named by this header and numbered.
  const col = printed && printed === above ? columnHead(first.rect, lines, others) : null;
  const shared = !!col?.below && col.row === 1 && col.head.text === printed!.text && !wordsAbove(col.below, lines, others) && !wordsLeftOf(col.below, lines, others);
  return shared ? { ...printed!, text: `${printed!.text} · 1` } : printed;
}

/**
 * The words for a step. `lines` are the printed lines of the step's page, undefined until read; `others` the boxes of
 * every widget on that page (pageRects), so words over another field are not taken for this one's. `head` is the
 * first answer of a row of several (WidgetStep.run), whose title a later one without words of its own takes, numbered.
 */
export function stepWords(step: WidgetStep, lines: readonly TextLine[] | undefined, others: readonly Rect[], head?: StepWords | null): StepWords {
  const f = step.field;
  const section = f.section?.trim() ?? '';
  const waiting: StepWords = { title: '', caption: '', options: (step.options ?? []).map(() => ''), one: false, known: false, rect: null };
  if (step.mode === 'choice' && !step.list) return boxesWords(step, lines, others);
  if (step.mode === 'check') {
    if (step.titleFrom === 'caption') return { title: f.label, caption: section, options: [], one: false, known: true, rect: f.captionRect ?? null };
    if (!lines) return waiting;
    const box = step.widgets[0].rect;
    const right = wordsRightOf(box, lines, others);
    // A box closing a paragraph ("… you may check this box . . . ☐") is named by what the paragraph says it is for.
    const para = right ? null : paragraphLeft(box, lines);
    const when = para ? checkWhen(para.text) || (para.lines > 1 ? firstClause(para.text) : '') : '';
    const left = right || when ? null : wordsLeftOf(box, lines, others);
    const title = right?.text || when || (sure(step) ? f.label : '') || left?.text || f.label;
    return { title, caption: section || questionFor(box, lines), options: [], one: false, known: true, rect: f.captionRect ?? right?.rect ?? (when ? para!.rect : null) ?? left?.rect ?? null };
  }
  const options = (step.options ?? []).map((o) => o.label);
  const caption = joined(section, f.dateHint);
  // A signature field is titled by its kind unless the file says more: words printed near one name its date as often as it.
  if (sure(step) || step.mode === 'sign') {
    const printed = lines && step.mode !== 'sign' ? fieldPrinted(step, lines, others) : null;
    return { title: f.label, caption, options, one: !step.multi, known: true, rect: f.captionRect ?? printed?.rect ?? null };
  }
  if (!lines) return waiting;
  const printed = fieldPrinted(step, lines, others);
  // A later column of a table of fields: named by the words that begin its row, its column's header over the title.
  const cell = printed ? null : rowLabel(step.widgets[0].rect, lines, others);
  // A later answer in a row of several, with no words of its own: the first one's title, numbered.
  const numbered = !printed && !cell && step.run && step.run.index > 0 && head?.title ? `${head.title.replace(/ · \d+$/, '')} · ${step.run.index + 1}` : '';
  // A row of a table whose rows are not named: its column's header, numbered by row.
  const col = printed || cell || numbered ? null : columnHead(step.widgets[0].rect, lines, others);
  const named = printed ?? cell?.title ?? (col && { ...col.head, text: col.rows > 1 ? `${col.head.text} · ${col.row}` : col.head.text }) ?? null;
  return { title: named?.text || numbered || f.label, caption: cell?.column ? joined(cell.column.text, f.dateHint) : caption, options, one: !step.multi, known: true, rect: f.captionRect ?? named?.rect ?? null };
}

/** A choice of boxes: the question printed over them as its title, and each box's words right of it as its option. */
function boxesWords(step: WidgetStep, lines: readonly TextLine[] | undefined, others: readonly Rect[]): StepWords {
  const f = step.field;
  const opts = step.options!;
  const needs = !sure(step) || opts.some((o) => !o.label) || !!step.siblings;
  if (needs && !lines) return { title: '', caption: '', options: opts.map(() => ''), one: false, known: false, rect: null };
  const boxes = step.widgets.filter((w) => w.page === f.page).map((w) => w.rect);
  const question = lines ? groupQuestion(boxes, lines, others) : null;
  const options = opts.map((o, i) => o.label || (lines ? wordsRightOf(o.widgets[0].rect, lines, others)?.text : '') || o.tip || `Option ${i + 1}`);
  const title = (sure(step) ? f.label : question?.text) || f.label;
  return { title, caption: '', options, one: step.siblings ? !!question?.one : !step.multi, known: true, rect: question?.text ? question.rect : null };
}
