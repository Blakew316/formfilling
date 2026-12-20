/**
 * The parts of one answer a fillable PDF splits over small text fields side by side (an SSN in fields of 3, 2 and 4
 * characters, a date as month, day and year, an EIN in 2 and 7), found from the fields' lengths and places so
 * src/ui/widgetSteps.ts makes each such answer one step, typed whole and written across its parts.
 */
import type { FieldKind, FormWidget, Rect } from '../engine/types';
import { readingOrder } from './tabOrder';

/** One field name's widgets, before they are made steps. */
export interface Unit {
  name: string;
  widgets: FormWidget[];
}

/** Part lengths that make one answer, and what they make. */
const PATTERNS: { lengths: number[]; kind: FieldKind; joiner: string; hint?: string }[] = [
  { lengths: [3, 2, 4], kind: 'ssn', joiner: '-' },
  { lengths: [2, 2, 4], kind: 'date', joiner: '/', hint: 'MM/DD/YYYY' },
  { lengths: [3, 3, 4], kind: 'phone', joiner: '-' },
  { lengths: [2, 7], kind: 'number', joiner: '-' },
  { lengths: [5, 4], kind: 'zip', joiner: '-' },
  { lengths: [2, 2, 2], kind: 'date', joiner: '/', hint: 'MM/DD/YY' },
  { lengths: [3, 4], kind: 'phone', joiner: '-' },
];

/** Kinds a part of a split answer can have; a field known to be a name or a city is not a part of one. */
const PART_KINDS = new Set<FieldKind>(['unknown', 'ssn', 'date', 'number', 'phone', 'zip']);

/** The split an answer's part lengths make, exactly; undefined when they make none. */
export function partPattern(lengths: readonly number[]): (typeof PATTERNS)[number] | undefined {
  return PATTERNS.find((p) => p.lengths.length === lengths.length && p.lengths.every((n, i) => lengths[i] === n));
}

/**
 * Small text fields side by side whose lengths make one answer (3-2-4 an SSN, 2-2-4 a date, 2-7 an EIN), each run of
 * them cut into such answers left to right ("9. Year or period requested" prints four dates in one row of 2-2-4
 * fields): a list of runs, each a list of answers, each a list of fields.
 */
export function partRuns(texts: readonly Unit[], all: readonly FormWidget[]): Unit[][][] {
  const fit = (u: Unit) => {
    const w = u.widgets[0];
    return u.widgets.length === 1 && !w.multiline && !!w.maxLength && w.maxLength <= 9 && PART_KINDS.has(w.kind);
  };
  const mid = (r: Rect) => r.y + r.h / 2;
  const cands = texts.filter(fit).sort((a, b) => readingOrder(a.widgets[0], b.widgets[0]));
  const rows: Unit[][] = [];
  let row: Unit[] = [];
  const flush = () => {
    if (row.length > 1) rows.push(row);
    row = [];
  };
  for (const unit of cands) {
    const w = unit.widgets[0];
    const prev = row[row.length - 1]?.widgets[0];
    const end = prev ? prev.rect.x + prev.rect.w : 0;
    const gap = prev ? w.rect.x - end : 0;
    const sameRow = !!prev && prev.page === w.page && Math.abs(mid(prev.rect) - mid(w.rect)) < Math.min(prev.rect.h, w.rect.h) / 2;
    const between = !!prev && all.some((o) => o !== prev && o !== w && o.page === w.page && o.rect.x >= end - 1 && o.rect.x + o.rect.w <= w.rect.x + 1 && Math.abs(mid(o.rect) - mid(w.rect)) < w.rect.h / 2);
    if (!sameRow || gap < -1 || gap > Math.max(16, w.rect.h * 1.2) || between) flush();
    row.push(unit);
  }
  flush();
  const out: Unit[][][] = [];
  for (const r of rows) {
    const chunks: Unit[][] = [];
    let i = 0;
    while (i < r.length) {
      const lengths = r.slice(i).map((u) => u.widgets[0].maxLength!);
      const p = PATTERNS.find((pat) => pat.lengths.every((n, k) => lengths[k] === n));
      if (p) {
        chunks.push(r.slice(i, i + p.lengths.length));
        i += p.lengths.length;
      } else i++;
    }
    if (chunks.length) out.push(chunks);
  }
  return out;
}
