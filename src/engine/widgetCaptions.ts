/**
 * Names a fillable PDF's own fields from the words printed around them, as a person reads the form: the
 * label left of a field on its row ("TELEPHONE NO.:"), else the words over it (a boxed form's caption at the
 * top of its cell), else the caption of the field it continues (a table's later rows, an address's second
 * line, the parts of a split social security number), else a label farther left, else the words under it
 * ("Signature of applicant" under its line), first of all on a page that prints its captions under the fields
 * (widgetUnder.ts). A checkbox or radio button is named by its option ("☐ Savings"), and the question its group
 * answers becomes its section ("Account Type").
 *
 * The printed caption also settles what a text field asks for when its tooltip or name is generated or names a
 * group, and takes someone else's details out of auto-fill: see widgetKinds.ts.
 * Called from src/ui/openDocument.ts right after detection, one page at a time; it changes only the
 * widgets' caption, captionRect, section and kind.
 */
import type { PageText } from './detect';
import { leftPhrase, lineThrough, phraseOf, rightPhrase, rowBand as band, wordsOf, type Phrase, type Word } from './pageWords';
import { buildSegments } from './textModel';
import type { FormWidget, Rect } from './types';
import { nameHint, refineKinds, sameSubject } from './widgetKinds';
import { linesBeside, linesOver, type NamingPage } from './widgetLabels';
import { captionsUnder } from './widgetUnder';
import { sections, tidyWidgetCaption, type Named } from './widgetSections';

const isBox = (w: FormWidget) => w.type === 'checkbox' || w.type === 'radio';
/** Enough to name something: an option can be one letter or a number range ("M", "11-100"), a text field's caption two letters. */
const lettered = (t: string, box = false) => (box ? /[\p{L}\p{N}]/u : /\p{L}.*\p{L}/u).test(t);
/** A bare item number printed before a caption ("5", "3a", "10.", "A."). */
const ITEM = /^(?:\(?\d{1,2}[a-z]?[.)]?|\([a-z]\)|[A-Z]\.)$/;
const overlapX = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
const sameRow = (a: Rect, b: Rect) => {
  const [alo, ahi] = band(a);
  const [blo, bhi] = band(b);
  return Math.min(ahi, bhi) - Math.max(alo, blo) > 2;
};
/** True when `o` sits over `r` in its column: overlapping its width, ending at or just inside its top. */
const isOver = (o: Rect, r: Rect) => overlapX(o, r) > 0.5 * Math.min(o.w, r.w) && o.y + o.h <= r.y + Math.min(4, 0.3 * r.h) && o.y < r.y;
const lineText = (line: Word[]) => line.map((w) => w.text).join(' ');
/** The printed name of one part of a date written in parts. */
const DATE_PART = /^(?:mm|dd|yy|yyyy|ccyy|month|day|year|mo|yr)$/i;

/** The leading words of a phrase that print `text`: an option claims only its own words, not the rest of the line. */
function wordsFor(words: Word[], text: string): Word[] {
  const kept: Word[] = [];
  let n = 0;
  for (const w of words) {
    if (kept.length && n >= text.length) break;
    kept.push(w);
    n += w.text.length + 1;
  }
  return kept;
}

/** Names every widget on one page from the page's printed words; see the file comment. */
export function captionWidgets(page: PageText, widgets: FormWidget[]): void {
  if (!widgets.length) return;
  const words = wordsOf(buildSegments(page.items, page.charWidth));
  if (!words.length) return;
  const rules = page.rules?.h ?? [];
  const order = [...widgets].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const owner = new Map<Word, FormWidget>();
  const named = new Map<FormWidget, Named>();
  const free = () => words.filter((w) => !owner.has(w));
  const stopsFor = (w: FormWidget) => widgets.filter((o) => o !== w).map((o) => o.rect);

  /** Reads a phrase as the field's caption and claims its words (an option claims only its own). */
  const take = (p: Phrase, w: FormWidget, from: Named['from']): Named | undefined => {
    const text = tidyWidgetCaption(p.text, isBox(w));
    if (!lettered(text, isBox(w))) return undefined;
    const kept = isBox(w) ? wordsFor(p.words, text) : p.words;
    kept.forEach((x) => owner.set(x, w));
    return { text, rect: phraseOf(kept).rect, from };
  };
  const pg: NamingPage = { words, widgets, free, stopsFor };
  const set = (w: FormWidget, got: Named | undefined) => {
    if (got) named.set(w, got);
    return !!got;
  };

  /**
   * True when `x` is the nearest printed word over another field `o` (no other word between them): it is that
   * field's caption. With `narrower`, only a field narrower than `w` counts (a table's cell under a heading
   * word, rather than the full-width line that runs under the whole header row).
   */
  const ownedElsewhere = (x: Word, w: FormWidget, narrower: boolean) => {
    const cx = (x.x0 + x.x1) / 2;
    return widgets.some((o) => {
      if (o === w || (narrower ? o.rect.w >= w.rect.w || x.x1 <= o.rect.x || x.x0 >= o.rect.x + o.rect.w : cx < o.rect.x || cx > o.rect.x + o.rect.w)) return false;
      if (!narrower && cx >= w.rect.x && cx <= w.rect.x + w.rect.w) return false;
      const top = o.rect.y + Math.min(o.rect.h, 20) * 0.45;
      if (x.baseline > top || o.rect.y - x.baseline > 2.6 * x.fontSize + 2) return false;
      return !words.some((v) => v !== x && v.baseline > x.baseline + 1.5 && v.baseline <= top && v.x1 > o.rect.x && v.x0 < o.rect.x + o.rect.w);
    });
  };

  // 1. Checkboxes and radio buttons, a row at a time: each takes its option from the side the row's options
  //    are printed on ("☐ Yes ☐ No" right, "Yes ☐ No ☐" left), else from the other side.
  const boxes = order.filter(isBox);
  const side = (w: FormWidget, right: boolean) => {
    const [lo, hi] = band(w.rect);
    let p = right ? rightPhrase(free(), lo, hi, w.rect.x + w.rect.w, 30, stopsFor(w)) : leftPhrase(free(), lo, hi, w.rect.x, 30, stopsFor(w));
    // "☐ $ ______ (Fixed amount)": the option is printed after the amount it asks for.
    const field = right && (!p || !lettered(p.text, true)) ? widgets.find((o) => o.type === 'text' && sameRow(o.rect, w.rect) && o.rect.x > w.rect.x && o.rect.x - (w.rect.x + w.rect.w) < 40) : undefined;
    if (field) p = rightPhrase(free(), lo, hi, field.rect.x + field.rect.w, 30, stopsFor(w));
    // Words ending in a colon or question mark ask the question, and an item number ("8.") numbers it; neither is an option.
    return p && lettered(p.text, true) && !/[:?]$/.test(p.text) && !(!right && /^\(?\d{1,2}[.)]$/.test(p.text)) ? p : undefined;
  };
  const leansRight = new Map<FormWidget, boolean>();
  for (const w of boxes) {
    const row = boxes.filter((o) => sameRow(o.rect, w.rect));
    const vote = row.reduce((n, o) => n + ((side(o, true)?.gap ?? 99) <= (side(o, false)?.gap ?? 99) ? 1 : -1), 0);
    leansRight.set(w, vote >= 0);
  }
  /**
   * An option printed on two or three lines beside its box ("MEDICARE" over "(Medicare #)"): the lines over it,
   * flush with it, near the box's top, and topping their block (not the tail of a paragraph over the box).
   */
  const optionLines = (p: Phrase, w: FormWidget): Word[] => {
    const lineUp = (pool: Word[], from: Word) => {
      const fs = from.fontSize;
      return pool.filter((x) => x.baseline < from.baseline - fs * 0.6 && x.baseline > from.baseline - fs * 2.1 && Math.abs(x.x0 - from.x0) <= 2).sort((a, b) => b.baseline - a.baseline)[0];
    };
    const out: Word[][] = [];
    let first = p.words[0];
    if (!/^[(\p{Ll}]/u.test(first.text)) return [];
    for (let k = 0; k < 3; k++) {
      const next = lineUp(words, first);
      if (!next) return out.flat();
      if (k === 2 || owner.has(next) || next.baseline < w.rect.y - next.fontSize * 1.2 - (k ? next.fontSize * 1.4 : 0)) return [];
      const line = lineThrough(words, next, first.x0 - 2, Infinity, stopsFor(w));
      if (line[0] !== next || /\.$/.test(line[line.length - 1].text) || line.some((x) => owner.has(x) || ownedElsewhere(x, w, false))) return [];
      out.unshift(line);
      first = next;
    }
    return [];
  };
  const pick = (w: FormWidget, right: boolean) => {
    const p = side(w, right);
    return p ? set(w, take(phraseOf([...optionLines(p, w), ...p.words], p.gap), w, right ? 'right' : 'left')) : false;
  };
  for (const w of boxes) pick(w, leansRight.get(w)!);
  for (const w of boxes.filter((b) => !named.has(b))) pick(w, !leansRight.get(w));

  // 2. A text field's label just left of it on its row: close, and reading as a label (short, or ending in ":").
  const rowLabel = (w: FormWidget, reach: number, pool = free()) => {
    const [lo, hi] = band(w.rect);
    return leftPhrase(pool, lo, hi, w.rect.x, reach, stopsFor(w));
  };
  const under = captionsUnder(words, widgets);
  for (const w of order.filter((x) => !isBox(x))) {
    if (set(w, besideOption(w))) continue;
    const p = rowLabel(w, 40);
    if (!p || !lettered(p.text) || unitOfField(p, w)) {
      if (!p) set(w, proseLead(w));
      continue;
    }
    // Where captions are printed under the fields, words left of a field lead its row ("Applicant #1:") when they
    // have no colon or the line under the field echoes the field's own name.
    const below = under ? underPhrase(w) : undefined;
    if (below && (!/[:?]\s*\*?$/.test(p.text) || sameSubject(nameHint(w), below.text))) continue;
    // A caption printed in the field's own top corner names it before any label farther off to the left.
    if (p.gap > 4 && free().some((x) => x.baseline >= w.rect.y - 1 && x.baseline <= w.rect.y + 0.6 * Math.min(w.rect.h, 20) && x.x0 >= w.rect.x - 2 && x.x0 <= w.rect.x + 0.3 * w.rect.w && /\p{L}/u.test(x.text))) continue;
    const label = /[:?#]\s*\*?$/.test(p.text) || p.words.length <= 8 || p.gap <= 8;
    if (!label || p.gap > Math.max(16, 2.2 * p.words[0].fontSize)) continue;
    const over = linesOver(pg, p, w);
    set(w, take(phraseOf([...over, ...linesBeside(pg, p, w, over)], p.gap), w, 'left'));
  }

  // 3. The rest, top to bottom: the words over the field, the field it continues, a farther label, the words under
  //    it (first, on a page that prints its captions under the fields).
  for (const w of order.filter((x) => !named.has(x))) {
    if (isBox(w)) set(w, overWords(w));
    else set(w, (under ? underWords(w) : undefined) ?? overWords(w) ?? columnHead(w) ?? continued(w) ?? farLabel(w) ?? underWords(w));
  }

  /** A text field right after a checkbox's option, or just under it ("☐ Other (specify) ____"): the option names it too. */
  function besideOption(w: FormWidget): Named | undefined {
    const p = rowLabel(w, 40, words);
    const r = w.rect;
    const over = words.filter((x) => x.baseline <= r.y + 1 && x.baseline > r.y - x.fontSize * 1.2 && x.x0 >= r.x - 4 && x.x0 < r.x + r.w / 2);
    const box = (p && owner.get(p.words[p.words.length - 1])) ?? over.map((x) => owner.get(x)).find((o) => o && isBox(o));
    const yesNo = box && /^(?:yes|no|y|n|s[ií]|oui|non|ja|nein)$/i.test(named.get(box)?.text ?? '');
    return box && isBox(box) && !yesNo && box.rect.x < w.rect.x && named.has(box) ? { ...named.get(box)!, option: box } : undefined;
  }

  /** A word or two printed just after another field on the row ("a.m.", "%"): that field's unit, not this one's label. */
  function unitOfField(p: Phrase, w: FormWidget): boolean {
    if (p.words.length > 2 || p.text.length > 6) return false;
    return widgets.some((o) => o !== w && !isBox(o) && sameRow(o.rect, w.rect) && Math.abs(p.words[0].x0 - (o.rect.x + o.rect.w)) <= 6);
  }

  /**
   * A field that starts a line of running text ("... this ____ day of / ____, 20__, between"): the words that
   * end the line before it lead into it, as a person reads the sentence.
   */
  function proseLead(w: FormWidget): Named | undefined {
    const r = w.rect;
    const [lo, hi] = band(r);
    const after = words.filter((x) => x.baseline >= lo && x.baseline <= hi && x.x0 >= r.x + r.w - 2 && x.x0 <= r.x + r.w + 10).sort((a, b) => a.x0 - b.x0)[0];
    if (!after) return undefined;
    const fs = after.fontSize;
    const prevY = Math.max(...words.filter((x) => x.baseline < after.baseline - fs * 0.6 && x.baseline > after.baseline - fs * 1.9).map((x) => x.baseline));
    if (!Number.isFinite(prevY)) return undefined;
    const prev = words.filter((x) => Math.abs(x.baseline - prevY) < 1.5).sort((a, b) => a.x0 - b.x0);
    const last = prev[prev.length - 1];
    // The line before ends in a field: this one carries that answer on ("located at ________ / ________").
    const ends = widgets.find((o) => o !== w && !isBox(o) && o.rect.x >= last.x1 - 2 && o.rect.y < prevY && o.rect.y + o.rect.h > prevY - fs * 0.5);
    if (ends) return named.has(ends) ? { ...named.get(ends)!, from: 'column' } : undefined;
    if (!/^\p{Ll}/u.test(last.text) || /[.:;!?]$/.test(last.text) || last.x1 < r.x + r.w || owner.has(last)) return undefined;
    const tail = [last];
    for (let i = prev.length - 2; i >= 0 && tail.length < 6; i--) {
      const x = prev[i];
      if (owner.has(x) || tail[0].x0 - x.x1 > fs * 1.1 || /[.,;:]$/.test(x.text)) break;
      tail.unshift(x);
    }
    return take(phraseOf(tail), w, 'left');
  }

  /** The words printed over the field: its cell's caption, or a caption set on up to three lines over it. */
  function overWords(w: FormWidget): Named | undefined {
    const r = w.rect;
    // A full-width line over a row of a table's cells: the headings over it name the cells, not the line.
    if (widgets.filter((o) => o.rect.w < r.w / 3 && isOver(r, o.rect) && o.rect.y - (r.y + r.h) < 4).length >= 3) return undefined;
    const inner = r.y + Math.min(r.h, 20) * 0.45;
    const overField = (x: Word) => x.x1 > r.x + 1 && ((x.x0 >= r.x - 12 && x.x0 < r.x + Math.max(r.w - 4, 4)) || overlapX({ x: x.x0, y: 0, w: x.x1 - x.x0, h: 1 }, r) > 0.5 * (x.x1 - x.x0));
    const cands = free().filter((x) => /\p{L}/u.test(x.text) && x.baseline <= inner && x.baseline >= r.y - 2.6 * x.fontSize - 2 && overField(x) && !ownedElsewhere(x, w, true));
    if (!cands.length) return undefined;
    const nearest = Math.max(...cands.map((x) => x.baseline));
    const onLine = cands.filter((x) => Math.abs(x.baseline - nearest) < 1.5).sort((a, b) => a.x0 - b.x0);
    const seed = onLine.find((x) => /\p{L}/u.test(x.text)) ?? onLine[0];
    // Another field, no much wider than this one, between those words and this field: the words are that field's.
    const between = widgets.some((o) => o !== w && o.rect.w <= 2.5 * r.w + 20 && isOver(o.rect, r) && o.rect.y + o.rect.h > nearest - 2 && o.rect.x < seed.x1 && o.rect.x + o.rect.w > seed.x0);
    if (between) return undefined;
    const stops = stopsFor(w);
    // Where the printed line starts: a line of prose that only runs on over the field is not its caption.
    const whole = lineThrough(words, seed, -Infinity, Infinity, stops);
    const mid = (whole[0].x0 + whole[whole.length - 1].x1) / 2;
    let line: Word[];
    if (whole.length <= 8 && mid > r.x && mid < r.x + r.w && whole.every((x) => !owner.has(x))) line = whole;
    else if (whole.filter((x) => x.x0 < r.x - 12 && !ITEM.test(x.text)).length >= 3) return undefined;
    else line = lineThrough(free(), seed, r.x - 12, Infinity, stops);
    // The words over the next field along are its caption, not this one's: over a row of boxes ("SSN EIN"), or
    // set apart by more than a space over a table's columns ("SERVICE  EMG"), unlike one caption over a field in
    // parts ("Social security number" over a number's three parts).
    const apart = (p: Word, q: Word) => isBox(w) || q.x0 - p.x1 > 0.5 * Math.max(p.fontSize, q.fontSize);
    const at = line.indexOf(seed);
    let a = at;
    let b = at;
    while (a > 0 && !(ownedElsewhere(line[a - 1], w, false) && apart(line[a - 1], line[a]))) a--;
    while (b < line.length - 1 && !(ownedElsewhere(line[b + 1], w, false) && apart(line[b], line[b + 1]))) b++;
    line = line.slice(a, b + 1);
    const lines = [line];
    let group: string | undefined;
    // A caption set on two or three lines, each starting (or centred) where the one under it starts, no rule between.
    for (let k = 0; k < 2; k++) {
      const top = line[0];
      const end = line[line.length - 1];
      const cx = (top.x0 + end.x1) / 2;
      const up = free().filter((x) => x.baseline < top.baseline - top.fontSize * 0.6 && x.baseline > top.baseline - top.fontSize * 1.7);
      const next = up.filter((x) => Math.abs(x.x0 - top.x0) <= 4).sort((p, q) => q.baseline - p.baseline)[0] ?? centred(up, cx, top);
      if (!next) break;
      const ruled = rules.some((l) => l.y > next.baseline && l.y < top.baseline - top.fontSize * 0.7 && l.x1 < top.x0 + 4 && l.x2 > top.x0 + 4);
      const above = lineThrough(free(), next, r.x - 12, Infinity, stops);
      const last = above[above.length - 1];
      if (ruled || /:$/.test(last.text) || (/\.$/.test(last.text) && above.length >= 3)) break;
      // A line running well past this field, or over a part of a date, captions the fields under it together
      // ("PATIENT'S BIRTH DATE" over "MM DD YY", "From" over a service date's parts).
      if ((end.x1 <= r.x + r.w + 4 && last.x1 > r.x + r.w + Math.max(20, r.w)) || DATE_PART.test(lineText(line))) {
        group = tidyWidgetCaption(lineText(above), false);
        break;
      }
      line = above;
      lines.unshift(line);
    }
    const all = lines.flat();
    const got = take(phraseOf(all, r.y - nearest), w, 'above');
    if (got) {
      const lead = leftPhrase(free(), all[0].baseline - 1.5, all[0].baseline + 1.5, all[0].x0, 60, stops);
      if (lead && lettered(lead.text)) got.rowLead = tidyWidgetCaption(lead.text, false);
      if (group && lettered(group)) got.group = group;
    }
    return got;
  }

  /** The line over `top` centred on the same spot (a heading set centred on two lines), if one is. */
  function centred(up: Word[], cx: number, top: Word): Word | undefined {
    const y = up.length ? Math.max(...up.map((x) => x.baseline)) : NaN;
    const row = up.filter((x) => Math.abs(x.baseline - y) < 1.5).sort((p, q) => p.x0 - q.x0);
    if (!row.length) return undefined;
    const nearest = row.reduce((a, b) => (Math.abs((b.x0 + b.x1) / 2 - cx) < Math.abs((a.x0 + a.x1) / 2 - cx) ? b : a));
    const line = lineThrough(row, nearest, -Infinity, Infinity, []);
    const mid = (line[0].x0 + line[line.length - 1].x1) / 2;
    return Math.abs(mid - cx) <= 6 && line[0].fontSize <= top.fontSize + 0.5 ? line[0] : undefined;
  }

  /** A field under another in the same column with nothing printed between: the column's caption, the first field's. */
  function columnHead(w: FormWidget): Named | undefined {
    const r = w.rect;
    const over = order
      .filter((o) => o !== w && !isBox(o) && o.rect.w <= 2.5 * r.w + 20 && r.x <= o.rect.x + 4 && isOver(o.rect, r) && r.y - (o.rect.y + o.rect.h) < Math.max(16, r.h * 1.5))
      .sort((a, b) => b.rect.y - a.rect.y)[0];
    const head = over && named.get(over);
    if (!head) return undefined;
    const x0 = Math.max(over.rect.x, r.x);
    const x1 = Math.min(over.rect.x + over.rect.w, r.x + r.w);
    const printed = words.some((x) => x.baseline > over.rect.y + over.rect.h + 1 && x.baseline - x.fontSize * 0.6 < r.y + 1 && x.x1 > x0 && x.x0 < x1);
    return printed ? undefined : { ...head, from: 'column' };
  }

  /**
   * A field right after another on its row with only a dash, slash or the other's unit between ("___-__-____",
   * "__ a.m. __ p.m."): one answer in parts, named by the first part.
   */
  function continued(w: FormWidget): Named | undefined {
    const r = w.rect;
    const prev = order
      .filter((o) => o !== w && !isBox(o) && named.has(o) && Math.abs(o.rect.y - r.y) <= 3 && Math.abs(o.rect.h - r.h) <= 4 && o.rect.x + o.rect.w <= r.x + 1 && r.x - (o.rect.x + o.rect.w) <= 24)
      .sort((a, b) => b.rect.x - a.rect.x)[0];
    if (!prev) return undefined;
    const [lo, hi] = band(r);
    const between = words.filter((x) => x.baseline >= lo && x.baseline <= hi && x.x0 >= prev.rect.x + prev.rect.w - 1 && x.x1 <= r.x + 1);
    const parts = between.filter((x) => !/^[-–—/().,:]+$/.test(x.text));
    if (parts.length > 1 || (parts.length === 1 && (parts[0].text.length > 5 || !/\p{L}/u.test(parts[0].text)))) return undefined;
    return { ...named.get(prev)!, from: 'column' };
  }

  /** A label farther left on the row, or a longer phrase just left of the field. */
  function farLabel(w: FormWidget): Named | undefined {
    const p = rowLabel(w, 250);
    if (!p || !lettered(p.text) || p.words.length > 16 || unitOfField(p, w)) return undefined;
    return take(p, w, 'left');
  }

  /** The words printed under the field's line, starting near its left end. */
  function underPhrase(w: FormWidget): Phrase | undefined {
    const r = w.rect;
    const bottom = r.y + r.h;
    const cands = free().filter((x) => x.baseline > bottom + 0.5 && x.baseline < bottom + 2.4 * x.fontSize && x.x0 >= r.x - 6 && x.x0 < r.x + r.w * 0.6);
    if (!cands.length) return undefined;
    const top = Math.min(...cands.map((x) => x.baseline));
    const seed = cands.filter((x) => Math.abs(x.baseline - top) < 1.5).sort((a, b) => a.x0 - b.x0)[0];
    return phraseOf(lineThrough(free(), seed, r.x - 6, r.x + r.w + 6, stopsFor(w)));
  }
  function underWords(w: FormWidget): Named | undefined {
    const p = underPhrase(w);
    return p && take(p, w, 'below');
  }

  for (const [w, n] of named) {
    w.caption = n.text;
    w.captionRect = n.rect;
  }
  sections(order, named, words, stopsFor);
  refineKinds(order, named, words);
}
