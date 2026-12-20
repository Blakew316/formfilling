/**
 * Saved answers stay with their blanks when detection changes. Blank ids count blanks in reading order, so a
 * detection that finds a blank more, one fewer, or one blank as two gives other blanks the stored ids. Opening a
 * stored document binds every answer, tick and signature to the blank it sits on (src/ui/rebind.ts) and moves the
 * blanks left empty on purpose with their blanks, without moving or rewriting anything. Built on synthetic page
 * text (tests/fixtures/pageText.ts): an application form with name, phone and email lines, a yes/no question, and
 * a signature and date line.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/ui/textMetrics', async () => {
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const textWidth = (text: string, size: number) => [...text].reduce((w, ch) => w + font.widthOfTextAtSize(ch, size), 0);
  return {
    DOC_FONT: 'Helvetica',
    DOC_LINE_HEIGHT: 1.2,
    MIN_FIT_SIZE: 8,
    baselineRatio: () => 0.9,
    textWidth,
    fitFontSize: (text: string, maxWidth: number, preferred: number) => {
      const natural = textWidth(text, preferred);
      return natural <= maxWidth ? preferred : Math.max(8, Math.floor(((preferred * maxWidth) / natural) * 10) / 10);
    },
    overflows: (text: string, width: number) => textWidth(text, 8) > width + 2,
  };
});

import { openBlanks } from '../src/engine/blanks';
import { detectFields } from '../src/engine/detect';
import { withTurns } from '../src/engine/pages';
import type { Field, Item, RawTextItem, Rules, TextItem } from '../src/engine/types';
import type { Content } from '../src/state/editor';
import { checkForField, inkForField, textsForField } from '../src/ui/fill';
import { printedItems } from '../src/ui/fit';
import { withPlaces } from '../src/state/places';
import { rebind } from '../src/ui/rebind';
import { relayout } from '../src/ui/relayout';
import { box, endOf, pageOf, rule, word } from './fixtures/pageText';

const INK = { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', aspect: 3 };

/** The form as detection reads it. `top` prints one more line above the others, as a later detection may find one. */
function form({ top = false } = {}): Field[] {
  const words: RawTextItem[] = [];
  const rules: Rules['h'] = [];
  const line = (caption: string, x: number, y: number, end: number) => {
    const w = word(caption, x, y);
    words.push(w);
    rules.push(rule(endOf(w) + 6, end, y + 1));
  };
  if (top) line('Applicant ID:', 36, 70, 300);
  line('Name:', 36, 100, 300);
  line('Phone:', 36, 130, 300);
  line('Email:', 36, 160, 300);
  words.push(word('Pets?', 36, 190), word('Yes', 100, 190), word('No', 150, 190));
  line('Signature:', 36, 230, 320);
  line('Date:', 330, 230, 560);
  return detectFields([pageOf(words, rules, [box(88, 190), box(138, 190)])]).fields;
}

const byLabel = (fields: Field[], label: string) => fields.find((f) => f.label === label)!;

/** As stored after filling: name and phone typed, Yes ticked (so No left empty), signed and dated; email left empty on purpose. */
function filled(fields: Field[]): Content {
  const f = (label: string) => byLabel(fields, label);
  const items: Item[] = [
    { ...textsForField(f('Name'), 'Jordan Ellison')[0], id: 'name' },
    { ...textsForField(f('Phone'), '512-555-0100')[0], id: 'phone' },
    { ...checkForField(f('Yes')), id: 'tick' },
    { ...inkForField(f('Signature'), INK, 'signature'), id: 'sign', placedAt: 1 },
    { ...textsForField(f('Date'), '12/19/2026')[0], id: 'date' },
  ];
  return { items, formValues: {}, skipped: [f('Email').id, f('No').id] };
}

/** What each blank holds, by the caption it is shown under: the answer's text, "tick" or "signature". */
function shown(content: Content, fields: Field[]): Record<string, string> {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const out: Record<string, string> = {};
  for (const it of content.items) {
    const field = it.fieldId ? byId.get(it.fieldId) : undefined;
    if (field) out[field.label] = it.type === 'text' ? it.text : it.type === 'check' ? 'tick' : 'signature';
  }
  return out;
}

const skippedLabels = (content: Content, fields: Field[]) => (content.skipped ?? []).map((id) => fields.find((f) => f.id === id)?.label ?? id).sort();

/** Every item with its blank id taken off: what is drawn and exported. */
const drawn = (items: readonly Item[]) => items.map(({ fieldId: _id, ...rest }) => rest);

/** The fields with ids given anew in reading order, as detection numbers them: blanks that write first, then checkboxes. */
function renumber(fields: Field[]): Field[] {
  const lines = fields.filter((f) => f.kind !== 'check').sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const boxes = fields.filter((f) => f.kind === 'check').sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  return [...lines.map((f, i) => ({ ...f, id: `p0-r${i}` })), ...boxes.map((f, i) => ({ ...f, id: `p0-g${lines.length + i}` }))];
}

/** The blank `label` read as two, split at `at`. */
function split(fields: Field[], label: string, at: number): Field[] {
  return renumber(
    fields.flatMap((f) => {
      if (f.label !== label) return [f];
      const end = f.rect.x + f.rect.w;
      return [
        { ...f, rect: { ...f.rect, w: at - 2 - f.rect.x } },
        { ...f, label: `${label} (2)`, rect: { ...f.rect, x: at + 2, w: end - at - 2 } },
      ];
    }),
  );
}

const before = form();
const stored = withPlaces(filled(before), before);
const legacy = filled(before);
const expected = { Name: 'Jordan Ellison', Phone: '512-555-0100', Yes: 'tick', Signature: 'signature', Date: '12/19/2026' };

describe('a stored document opened after detection changed', () => {
  it('binds every answer to its blank when the ids are given in another order', () => {
    // Each blank takes the id of the next one round, and the two checkboxes swap theirs.
    const ids = before.map((f) => f.id);
    const after = before.map((f, i) => ({ ...f, id: f.kind === 'check' ? (f.id === 'p0-g5' ? 'p0-g6' : 'p0-g5') : ids[(i + 1) % 5] }));
    for (const content of [stored, legacy]) {
      const open = rebind(content, after);
      expect(shown(open, after)).toEqual(expected);
      expect(drawn(open.items)).toEqual(drawn(content.items));
    }
    expect(skippedLabels(rebind(stored, after), after)).toEqual(['Email', 'No']);
    // Written into the PDF exactly as before: an answer is fitted to the blank it is bound to.
    expect(drawn(printedItems(rebind(stored, after).items, after, () => 612))).toEqual(drawn(printedItems(stored.items, before, () => 612)));
  });

  it('keeps every answer and skip with its blank when a blank is found above the others', () => {
    const after = form({ top: true });
    expect(after[0].label).toBe('Applicant ID');
    expect(byLabel(after, 'Name').id).toBe('p0-r1');
    for (const content of [stored, legacy]) {
      const open = rebind(content, after);
      expect(shown(open, after)).toEqual(expected);
      expect(drawn(open.items)).toEqual(drawn(content.items));
    }
    expect(skippedLabels(rebind(stored, after), after)).toEqual(['Email', 'No']);
    // The new blank is neither filled nor left empty: it is asked for, and so is nothing else.
    const open = rebind(stored, after);
    expect(openBlanks({ fields: after, items: open.items, skipped: open.skipped, isOthers: () => false }).map((b) => b.label)).toEqual(['Applicant ID']);
  });

  it('follows the skips of a document stored before places were kept only where its answers show the way', () => {
    const after = form({ top: true });
    // Email lies between answered blanks that all moved one on, so its skip moves too. The No box comes after the
    // last answered checkbox, where a box may have been found that no answer shows: asked for again, never another
    // box hidden in its place.
    expect(skippedLabels(rebind(legacy, after), after)).toEqual(['Email']);
  });

  it('binds an answer to the half it sits on when its blank is read as two, and keeps a skipped blank skipped in both halves', () => {
    const after = split(split(before, 'Name', 180), 'Email', 160);
    const open = rebind(stored, after);
    expect(shown(open, after)).toEqual(expected);
    expect(drawn(open.items)).toEqual(drawn(stored.items));
    expect(skippedLabels(open, after)).toEqual(['Email', 'Email (2)', 'No']);
    expect(openBlanks({ fields: after, items: open.items, skipped: open.skipped, isOthers: () => false }).map((b) => b.label)).toEqual(['Name (2)']);
  });

  it('takes the id off an answer whose blank is no longer found, and leaves the answer where it is', () => {
    const after = renumber(before.filter((f) => f.label !== 'Phone' && f.label !== 'Email'));
    for (const content of [stored, legacy]) {
      const open = rebind(content, after);
      const { Phone: _gone, ...rest } = expected;
      expect(shown(open, after)).toEqual(rest);
      const phone = open.items.find((it) => it.id === 'phone')!;
      expect(phone.fieldId).toBeUndefined();
      expect(drawn([phone])).toEqual(drawn(content.items.filter((it) => it.id === 'phone')));
    }
    // The skipped email blank went too; the No box keeps its skip.
    expect(skippedLabels(rebind(stored, after), after)).toEqual(['No']);
  });

  it('keeps an answer moved by hand with the blank it was written into, even over another blank', () => {
    const phone = byLabel(before, 'Phone');
    // Dragged down onto the email line.
    const moved = (c: Content): Content => ({ ...c, items: c.items.map((it) => (it.id === 'phone' ? { ...(it as TextItem), y: (it as TextItem).y + 30, placed: 'user' as const } : it)) });
    const after = form({ top: true });
    const open = rebind(withPlaces(moved(filled(before)), before), after);
    expect(open.items.find((it) => it.id === 'phone')!.fieldId).toBe(byLabel(after, 'Phone').id);
    expect(phone.id).not.toBe(byLabel(after, 'Phone').id);
    // Stored before places were kept: the answers around it show its id moved one on with theirs.
    expect(rebind(moved(filled(before)), after).items.find((it) => it.id === 'phone')!.fieldId).toBe(byLabel(after, 'Phone').id);
  });

  it('changes nothing when the blanks are as they were', () => {
    const open = rebind(stored, before);
    expect(open.items).toBe(stored.items);
    expect(open.skipped).toBe(stored.skipped);
    expect(open).not.toHaveProperty('places');
    expect(rebind(legacy, before)).toBe(legacy);
  });

  it('leaves alone ids that are not detected blanks’: form fields and their steps', () => {
    const content: Content = { ...legacy, items: [...legacy.items, { ...inkForField(byLabel(before, 'Date'), INK, 'initials'), id: 'w', fieldId: 'widget-p0-w3', x: 400, y: 400 }], skipped: ['widget-p0-w1', 'p0-w2', ...legacy.skipped!] };
    const open = rebind(content, form({ top: true }));
    expect(open.items.find((it) => it.id === 'w')!.fieldId).toBe('widget-p0-w3');
    expect(open.skipped!.slice(0, 2)).toEqual(['widget-p0-w1', 'p0-w2']);
  });
});

describe('reopening shows a stored document exactly as it was stored', () => {
  it('neither moves nor resizes answers stored with places, and binds them to their blanks', () => {
    const after = form({ top: true });
    // Smaller than the rules would write it now, and a little right of where they would put it.
    const own = { ...stored, items: stored.items.map((it) => (it.id === 'name' ? { ...(it as TextItem), fontSize: 9, x: (it as TextItem).x + 1 } : it)) };
    const open = relayout(own, after);
    expect(drawn(open.items)).toEqual(drawn(own.items));
    expect(shown(open, after)).toEqual(expected);
    expect(open).not.toHaveProperty('places');
  });

  it('drops only a text box left empty', () => {
    const empty = { ...textsForField(byLabel(before, 'Email'), '')[0], id: 'empty' };
    const open = relayout({ ...stored, items: [...stored.items, empty] }, before);
    expect(open.items.map((it) => it.id)).toEqual(stored.items.map((it) => it.id));
  });

  it('shows what was stored before places were kept as it was stored too, where every blank is now found a little off', () => {
    // Each box a point and a quarter left and a point lower, as a later reading of the same rules may find it.
    const after = form({ top: true }).map((f) => ({ ...f, rect: { ...f.rect, x: f.rect.x - 1.25, y: f.rect.y + 1.2 }, baseline: f.baseline + 1.2 }));
    const { fieldId: _none, ...note } = textsForField(byLabel(before, 'Email'), 'see page 2')[0];
    const own: Content = { ...legacy, items: [...legacy.items, { ...note, id: 'note' }] };
    const open = relayout(own, after);
    expect(drawn(open.items)).toEqual(drawn(own.items));
    expect(shown(open, after)).toEqual(expected);
    // Text typed loose stays loose, wherever it sits.
    expect(open.items.find((it) => it.id === 'note')).not.toHaveProperty('fieldId');
  });

  it('leaves an answer stored before places were kept at the size it was written, even where the rules now write it larger', () => {
    const own = { ...legacy, items: legacy.items.map((it) => (it.id === 'name' ? { ...(it as TextItem), fontSize: 9 } : it)) };
    expect(relayout(own, before)).toBe(own);
  });
});

describe('a document on a page the view shows turned', () => {
  // A sheet scanned sideways: the view turns it a quarter upright (612 x 792), and blanks are told on it as shown.
  const upright = [{ width: 612, height: 792, turn: 90 as const }];
  /** As the editor stores it there: the turns the pages are shown under, and the places of the blanks it names. */
  const storedTurned = withPlaces(withTurns(filled(before), upright), before);

  it('keeps every answer and every blank left empty with its blank when the blanks are renumbered', () => {
    expect(storedTurned.turns).toEqual([90]);
    const after = form({ top: true });
    const open = relayout(storedTurned, after, upright);
    expect(shown(open, after)).toEqual(expected);
    expect(drawn(open.items)).toEqual(drawn(storedTurned.items));
    // The No box is found again only by its stored place: the places come through with the turns.
    expect(skippedLabels(open, after)).toEqual(['Email', 'No']);
    expect(open.turns).toEqual([90]);
    expect(open).not.toHaveProperty('places');
  });

  it('reads no stored place on a page shown turned another way than when it was stored', () => {
    // Stored while the page was shown as its file says (792 x 612). The blanks now found on the turned page have
    // the boxes the stored places name, on another part of the sheet.
    const sideways = withPlaces(filled(before), before);
    const open = relayout(sideways, before, upright);
    // Every answer moved with the sheet and names no blank; no blank is taken as left empty.
    expect(open.items.map((it) => it.id)).toEqual(sideways.items.map((it) => it.id));
    expect(open.items.filter((it) => it.fieldId)).toEqual([]);
    expect(open.skipped ?? []).toEqual([]);
    expect(open.items.find((it) => it.id === 'name')!.x).not.toBe(sideways.items.find((it) => it.id === 'name')!.x);
    // So every blank that takes writing is asked for again, the one left empty before included.
    expect(openBlanks({ fields: before, items: open.items, skipped: open.skipped, isOthers: () => false }).map((b) => b.label).sort()).toEqual(['Date', 'Email', 'Name', 'Phone', 'Signature']);
    expect(open.turns).toEqual([90]);
    expect(open).not.toHaveProperty('places');
  });
});
