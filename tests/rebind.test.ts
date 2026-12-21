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
import { evenLines, printedItems } from '../src/ui/fit';
import { hasPlaces, likeness, placeOf, stampOf, withPlaces } from '../src/state/places';
import { baseOf, mergeDocs, type SyncDoc } from '../src/state/sync';
import { rebind } from '../src/ui/rebind';
import { textWidth } from '../src/ui/textMetrics';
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

/** The fields as found on another page of the document. */
const onPage = (fields: Field[], page: number): Field[] => fields.map((f) => ({ ...f, page, id: f.id.replace(/^p\d+/, `p${page}`) }));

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

  it('keeps an answer whose blank is no longer found out of the steps, and leaves the answer where it is', () => {
    const after = renumber(before.filter((f) => f.label !== 'Phone' && f.label !== 'Email'));
    for (const content of [stored, legacy]) {
      const open = rebind(content, after);
      const { Phone: _gone, ...rest } = expected;
      expect(shown(open, after)).toEqual(rest);
      const phone = open.items.find((it) => it.id === 'phone')!;
      // The id it was stored under is the signature line's now: it names no blank of this session.
      expect(after.some((f) => f.id === phone.fieldId)).toBe(false);
      expect(drawn([phone])).toEqual(drawn(content.items.filter((it) => it.id === 'phone')));
      expect(open1(after, open)).toEqual([]);
    }
    // Stored with places, the answer and the mark on the email line keep a name for their blanks, with the places.
    const open = rebind(stored, after);
    expect(open.items.find((it) => it.id === 'phone')!.fieldId).toBe('p0-x0');
    expect(open.parked).toEqual({ 'p0-x0': stored.places![byLabel(before, 'Phone').id], 'p0-x1': stored.places![byLabel(before, 'Email').id] });
    expect(skippedLabels(open, after)).toEqual(['No', 'p0-x1']);
    // Stored before places were kept there is nothing to find the blank by again: the answer keeps no id.
    expect(rebind(legacy, after).items.find((it) => it.id === 'phone')!.fieldId).toBeUndefined();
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
    const own: Content = { ...legacy, items: [...legacy.items, { ...note, id: 'note', y: note.y + 150 }] };
    const open = relayout(own, after);
    expect(drawn(open.items)).toEqual(drawn(own.items));
    expect(shown(open, after)).toEqual(expected);
    // Text typed loose on no blank stays loose.
    expect(open.items.find((it) => it.id === 'note')).not.toHaveProperty('fieldId');
  });

  it('leaves an answer stored before places were kept at the size it was written, even where the rules now write it larger', () => {
    const own = { ...legacy, items: legacy.items.map((it) => (it.id === 'name' ? { ...(it as TextItem), fontSize: 9 } : it)) };
    expect(relayout(own, before)).toBe(own);
  });

  it('leaves two answers of different sizes on one printed line as stored when they were stored with places', () => {
    const fields = ruled([
      ['City:', 36, 100, 300],
      ['County:', 320, 100, 560],
    ]);
    const at = (label: string, answer: string, fontSize: number, id: string) => ({ ...(textsForField(byLabel(fields, label), answer)[0] as TextItem), id, fontSize });
    const plain: Content = { items: [at('City', 'Austin', 10, 'city'), at('County', 'Travis', 9, 'county')], formValues: {} };
    const sizes = (c: Content) => c.items.map((it) => (it as TextItem).fontSize);
    expect(sizes(relayout(withPlaces(plain, fields), fields))).toEqual([10, 9]);
    // Stored before places were kept, the same line is mended to one size.
    expect(sizes(relayout(plain, fields))).toEqual([10, 10]);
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

  it('still reads the places stored for the pages shown as they were', () => {
    // A second page, shown as its file says then and now. Its phone number was dragged down onto the email line.
    const second = onPage(before, 1);
    const phone = { ...textsForField(byLabel(second, 'Phone'), '512-555-0100')[0], id: 'phone2' };
    const both = withPlaces({ ...filled(before), items: [...filled(before).items, { ...phone, y: phone.y + 30, placed: 'user' }] }, [...before, ...second]);
    // The first page is now shown turned; on the second a line is found above the others.
    const later = onPage(form({ top: true }), 1);
    const open = relayout(both, [...before, ...later], [...upright, { width: 612, height: 792 }]);
    expect(open.items.find((it) => it.id === 'phone2')!.fieldId).toBe(byLabel(later, 'Phone').id);
  });
});

/** Ruled lines with their captions in front, as detection reads them: [caption, x, baseline, where the rule ends]. */
function ruled(lines: [string, number, number, number][]): Field[] {
  const words: RawTextItem[] = [];
  const rules: Rules['h'] = [];
  for (const [caption, x, y, end] of lines) {
    const w = word(caption, x, y);
    words.push(w);
    rules.push(rule(endOf(w) + 6, end, y + 1));
  }
  return detectFields([pageOf(words, rules)]).fields;
}

const open1 = (fields: Field[], content: Content) => openBlanks({ fields, items: content.items, skipped: content.skipped, isOthers: () => false }).map((b) => b.label);

describe('blanks left empty on purpose, opened again on the same blanks', () => {
  it('stay with their own blank where detection reads another blank over it', () => {
    // As on a lease's "If yes, explain" lines: the box of one line lies over most of the next line's.
    const email = byLabel(before, 'Email');
    const over: Field = { ...email, id: 'p0-r9', label: 'Explain', rect: { ...email.rect, y: email.rect.y - 3 }, baseline: email.baseline - 3 };
    const fields = [...before, over];
    const one = withPlaces({ items: [], formValues: {}, skipped: [email.id] }, fields);
    expect(skippedLabels(rebind(one, fields), fields)).toEqual(['Email']);
    const other = withPlaces({ items: [], formValues: {}, skipped: [over.id] }, fields);
    expect(skippedLabels(rebind(other, fields), fields)).toEqual(['Explain']);
    // Both left empty: both stay.
    const both = withPlaces({ items: [], formValues: {}, skipped: [email.id, over.id] }, fields);
    expect(skippedLabels(rebind(both, fields), fields)).toEqual(['Email', 'Explain']);
  });

  it('are kept in a document stored before places were kept that has no answer written in place', () => {
    const f = (label: string) => byLabel(before, label);
    // Only a signature, dragged a little by hand; every other line left empty on purpose.
    const sign = { ...inkForField(f('Signature'), INK, 'signature'), id: 'sign', placedAt: 1 };
    const content: Content = { items: [{ ...sign, x: sign.x + 3, placed: 'user' }], formValues: {}, skipped: [f('Name').id, f('Phone').id, f('Email').id, f('Date').id] };
    expect(rebind(content, before)).toBe(content);
    // Nothing but blanks left empty.
    const only: Content = { items: [], formValues: {}, skipped: [f('Email').id, f('No').id] };
    expect(rebind(only, before)).toBe(only);
  });

  it('are kept where the stored places do not cover them', () => {
    // A copy stored with places merged with one from before places were kept, in which the date was left empty.
    const date = byLabel(before, 'Date');
    const undated = filled(before);
    const content = withPlaces({ ...undated, items: undated.items.filter((it) => it.id !== 'date'), skipped: [...undated.skipped!, date.id] }, before.filter((f) => f !== date));
    expect(hasPlaces(content)).toBe(true);
    expect(content.places).not.toHaveProperty(date.id);
    expect(skippedLabels(rebind(content, before), before)).toEqual(['Date', 'Email', 'No']);
  });
});

describe('answers placed by hand in a document stored before places were kept', () => {
  it('keeps a signature enlarged by hand with its own line though it now reaches into the line under it', () => {
    const fields = ruled([
      ['Signature:', 36, 230, 320],
      ['Name:', 36, 250, 320],
    ]);
    const sig = byLabel(fields, 'Signature');
    const ink = inkForField(sig, INK, 'signature');
    // Pulled out by its lower corner to twice the size: its top-left corner stays.
    const grown = { ...ink, id: 'sign', placedAt: 1, w: ink.w * 2, h: ink.h * 2, placed: 'user' as const };
    const open = rebind({ items: [grown], formValues: {} }, fields);
    expect(open.items[0].fieldId).toBe(sig.id);
    expect(open1(fields, open)).toEqual(['Name']);
  });

  it('binds them to the blanks they sit on where a blank found since has taken their ids', () => {
    const lines = (found: boolean): Field[] =>
      ruled([
        ['Name:', 36, 100, 300],
        ['Phone:', 36, 130, 300],
        ['Email:', 36, 160, 300],
        ...(found ? ([['Employer:', 36, 210, 300]] as [string, number, number, number][]) : []),
        ['Signature:', 36, 230, 320],
        ['Date:', 330, 230, 560],
      ]);
    const was = lines(false);
    const now = lines(true);
    const f = (label: string) => byLabel(was, label);
    const sign = inkForField(f('Signature'), INK, 'signature');
    const date = textsForField(f('Date'), '12/19/2026')[0];
    const content: Content = {
      items: [
        { ...textsForField(f('Name'), 'Jordan Ellison')[0], id: 'name' },
        { ...textsForField(f('Phone'), '512-555-0100')[0], id: 'phone' },
        // Enlarged a fifth by its upper corner: its foot stays on its line.
        { ...sign, id: 'sign', placedAt: 1, y: sign.y - sign.h * 0.2, w: sign.w * 1.2, h: sign.h * 1.2, placed: 'user' },
        // Nudged two points right with the arrow keys.
        { ...date, id: 'date', x: date.x + 2, placed: 'user' },
      ],
      formValues: {},
      skipped: [f('Email').id],
    };
    expect(byLabel(now, 'Employer').id).toBe(f('Signature').id);
    const open = rebind(content, now);
    expect(shown(open, now)).toEqual({ Name: 'Jordan Ellison', Phone: '512-555-0100', Signature: 'signature', Date: '12/19/2026' });
    expect(drawn(open.items)).toEqual(drawn(content.items));
    // The line found since is asked for, and nothing else.
    expect(open1(now, open)).toEqual(['Employer']);
  });
});

describe('answers placed by hand whose ids other blanks carry now, in a document stored before places were kept', () => {
  it('stay with the blanks they sit on where a line no longer found has given their ids to the blanks after it', () => {
    const lines = (found: boolean): Field[] =>
      ruled([
        ['Name:', 36, 100, 300],
        ['Phone:', 36, 130, 300],
        ...(found ? ([['Fax:', 36, 160, 300]] as [string, number, number, number][]) : []),
        ['Employer:', 36, 190, 300],
        ['Signature:', 36, 230, 320],
        ['Date:', 36, 260, 320],
      ]);
    const was = lines(true);
    const now = lines(false);
    const f = (label: string) => byLabel(was, label);
    const employer = textsForField(f('Employer'), 'Acme Supply')[0];
    const sign = inkForField(f('Signature'), INK, 'signature');
    const content: Content = {
      items: [
        { ...textsForField(f('Name'), 'Jordan Ellison')[0], id: 'name' },
        { ...textsForField(f('Phone'), '512-555-0100')[0], id: 'phone' },
        // Nudged two points down and right with the arrow keys.
        { ...employer, id: 'employer', x: employer.x + 2, y: employer.y + 2, placed: 'user' },
        // Enlarged a fifth by its lower corner: its upper corner stays.
        { ...sign, id: 'sign', placedAt: 1, w: sign.w * 1.2, h: sign.h * 1.2, placed: 'user' },
      ],
      formValues: {},
    };
    // The employer's id is the signature line's now, and the signature's the line under it.
    expect(byLabel(now, 'Signature').id).toBe(f('Employer').id);
    expect(byLabel(now, 'Date').id).toBe(f('Signature').id);
    const open = rebind(content, now);
    expect(shown(open, now)).toEqual({ Name: 'Jordan Ellison', Phone: '512-555-0100', Employer: 'Acme Supply', Signature: 'signature' });
    expect(drawn(open.items)).toEqual(drawn(content.items));
    expect(open1(now, open)).toEqual(['Date']);
  });

  it('a typed answer nudged by hand stays in its own blank, not the one beside it on that line or the line above', () => {
    /** Two blanks on one line under a name line, with one more line between that is found only in one of the two readings. */
    const lines = (between: boolean): Field[] =>
      ruled([
        ['Name:', 36, 100, 300],
        ...(between ? ([['Unit:', 36, 160, 300]] as [string, number, number, number][]) : []),
        ['Phone:', 36, 230, 200],
        ['Email:', 220, 230, 560],
      ]);
    /** The blank the answer typed into `label` and nudged two points down and right is bound to, stored on `was` and opened on `now`. */
    const boundOf = (was: Field[], now: Field[], label: string): string | undefined => {
      const typed = textsForField(byLabel(was, label), 'x')[0];
      const content: Content = { items: [{ ...textsForField(byLabel(was, 'Name'), 'Jordan Ellison')[0], id: 'name' }, { ...typed, id: 'a', x: typed.x + 2, y: typed.y + 2, placed: 'user' }], formValues: {} };
      const id = rebind(content, now).items.find((it) => it.id === 'a')!.fieldId;
      return now.find((f) => f.id === id)?.label;
    };
    const [without, withIt] = [lines(false), lines(true)];
    // A line found since: the email's id is the phone blank's now (beside it), the phone's the new line's (above it).
    expect(byLabel(withIt, 'Phone').id).toBe(byLabel(without, 'Email').id);
    expect(boundOf(without, withIt, 'Email')).toBe('Email');
    expect(byLabel(withIt, 'Unit').id).toBe(byLabel(without, 'Phone').id);
    // The new line starts left of the phone blank: the answer lies across it, though not on its line.
    expect(byLabel(withIt, 'Unit').rect.x).toBeLessThan(byLabel(without, 'Phone').rect.x);
    expect(boundOf(without, withIt, 'Phone')).toBe('Phone');
    // A line no longer found: the phone's id is the email blank's now, after it on the line.
    expect(byLabel(without, 'Email').id).toBe(byLabel(withIt, 'Phone').id);
    expect(boundOf(withIt, without, 'Phone')).toBe('Phone');
  });

  it('a signature made larger stays with its own line, not the blank beside it on that line', () => {
    const lines = (found: boolean): Field[] =>
      ruled([
        ['Name:', 36, 100, 300],
        ...(found ? ([['Employer:', 36, 190, 300]] as [string, number, number, number][]) : []),
        ['Date:', 36, 230, 200],
        ['Signature:', 220, 230, 560],
      ]);
    const was = lines(false);
    const now = lines(true);
    const sign = inkForField(byLabel(was, 'Signature'), INK, 'signature');
    const content: Content = {
      items: [
        { ...textsForField(byLabel(was, 'Name'), 'Jordan Ellison')[0], id: 'name' },
        // Enlarged a fifth by its upper corner: its foot stays on its line.
        { ...sign, id: 'sign', placedAt: 1, y: sign.y - sign.h * 0.2, w: sign.w * 1.2, h: sign.h * 1.2, placed: 'user' },
      ],
      formValues: {},
    };
    // The line found since took the date line's id, and the date line the signature's.
    expect(byLabel(now, 'Date').id).toBe(byLabel(was, 'Signature').id);
    const open = rebind(content, now);
    expect(shown(open, now)).toEqual({ Name: 'Jordan Ellison', Signature: 'signature' });
    expect(open1(now, open)).toEqual(['Employer', 'Date']);
  });

  it('a signature made larger stays with its own line, not the blank after it on that line', () => {
    const lines = (found: boolean): Field[] =>
      ruled([
        ['Name:', 36, 100, 300],
        ...(found ? ([['Fax:', 36, 160, 300]] as [string, number, number, number][]) : []),
        ['Signature:', 36, 230, 320],
        ['Date:', 330, 230, 560],
      ]);
    const was = lines(true);
    const now = lines(false);
    const sign = inkForField(byLabel(was, 'Signature'), INK, 'signature');
    const content: Content = {
      items: [
        { ...textsForField(byLabel(was, 'Name'), 'Jordan Ellison')[0], id: 'name' },
        { ...sign, id: 'sign', placedAt: 1, y: sign.y - sign.h * 0.2, w: sign.w * 1.2, h: sign.h * 1.2, placed: 'user' },
      ],
      formValues: {},
    };
    // The fax line is no longer found: the signature's id is the date line's now.
    expect(byLabel(now, 'Date').id).toBe(byLabel(was, 'Signature').id);
    const open = rebind(content, now);
    expect(shown(open, now)).toEqual({ Name: 'Jordan Ellison', Signature: 'signature' });
    expect(open1(now, open)).toEqual(['Date']);
  });
});

/** A blank with the box and baseline detection reads for it on a public form. */
const read = (id: string, label: string, [x, y, w, h]: [number, number, number, number], baseline: number, kind: Field['kind'] = 'unknown'): Field => ({
  id,
  page: 0,
  rect: { x, y, w, h },
  baseline,
  fontSize: 10,
  kind,
  label,
  confidence: 'none',
  source: 'line',
});

describe('an answer placed by hand, opened again on the same blanks', () => {
  it('stays with its own blank when stored with places, though it was nudged onto a blank that lies across its own', () => {
    // The second and third "explain" lines of a lease application: the third's box lies over most of the second's.
    const fields = [read('p0-r6', 'Third line', [64.8, 115.4, 503.9, 19.5], 133.4), read('p0-r19', 'Second line', [64.8, 112.3, 511.2, 12.5], 121.8)];
    const typed = textsForField(fields[1], 'See attached')[0];
    // Six points down by hand: off its own line's band, still well above the third line.
    const content = withPlaces({ items: [{ ...typed, id: 'a', y: typed.y + 6, placed: 'user' }], formValues: {} }, fields);
    const open = rebind(content, fields);
    expect(shown(open, fields)).toEqual({ 'Second line': 'See attached' });
    expect(open1(fields, open)).toEqual(['Third line']);
  });

  it('stays with its own blank when stored before places were kept, though it was nudged towards the line under it', () => {
    // An amount box over a full-width line, as on a state withholding form.
    const fields = [read('p0-r0', 'Above', [36, 300, 200, 12.5], 309.5), read('p0-r1', 'Amount', [501.0, 335.7, 71.9, 10.0], 343.3), read('p0-r2', 'Under', [36.0, 341.6, 540.0, 12.5], 351.1)];
    const typed = textsForField(fields[1], '120')[0];
    const content: Content = { items: [{ ...textsForField(fields[0], 'Jordan Ellison')[0], id: 'w' }, { ...typed, id: 'a', y: typed.y + 6, placed: 'user' }], formValues: {} };
    expect(rebind(content, fields)).toBe(content);
    expect(open1(fields, content)).toEqual(['Under']);
  });

  it('stays with its own blank when stored before places were kept, though it was nudged up onto the line of a blank that lies across its own', () => {
    const fields = [read('p0-r6', 'Third line', [64.8, 115.4, 503.9, 19.5], 133.4), read('p0-r19', 'Second line', [64.8, 112.3, 511.2, 12.5], 121.8)];
    const typed = textsForField(fields[0], 'See attached')[0];
    // Eleven points up by hand: still inside its own box, and now on the second line's own height.
    const content: Content = { items: [{ ...typed, id: 'a', y: typed.y - 11, placed: 'user' }], formValues: {} };
    expect(rebind(content, fields)).toBe(content);
    expect(open1(fields, content)).toEqual(['Second line']);
  });

  it('keeps a signature made larger down over the next line with its own line, stored before places were kept', () => {
    // A signature line with a full-width line under it, as on a federal transcript request.
    const fields = [read('p0-r0', 'Above', [65.2, 640, 200, 12.5], 649.5), read('p0-r1', 'Signature', [65.2, 678.4, 279.6, 19.5], 696.4, 'signature'), read('p0-r2', 'Sign', [65.2, 706.7, 511.1, 12.5], 716.2)];
    const ink = inkForField(fields[1], INK, 'signature');
    // Twice as large by its lower right corner: the upper left corner stays where it was.
    const big = { ...ink, id: 'sign', placedAt: 1, w: ink.w * 2, h: ink.h * 2, placed: 'user' as const };
    const content: Content = { items: [{ ...textsForField(fields[0], 'Jordan Ellison')[0], id: 'w' }, big], formValues: {} };
    expect(rebind(content, fields)).toBe(content);
    expect(open1(fields, content)).toEqual(['Sign']);
  });
});

describe('an answer whose line is no longer found', () => {
  // Occupant rows a line apart.
  const rows = ruled([
    ['Tenant 1:', 36, 100, 300],
    ['Tenant 2:', 36, 114, 300],
    ['Tenant 3:', 36, 128, 300],
  ]);
  const second = { ...textsForField(byLabel(rows, 'Tenant 2'), 'Ben Ito')[0], id: 't2' };
  const content: Content = { items: [{ ...textsForField(byLabel(rows, 'Tenant 1'), 'Ana Ruiz')[0], id: 't1' }, second], formValues: {} };

  it('is tied to no blank in a document stored before places were kept, not to the line under it', () => {
    const now = renumber(rows.filter((f) => f.label !== 'Tenant 2'));
    expect(byLabel(now, 'Tenant 3').id).toBe(second.fieldId);
    const open = rebind(content, now);
    expect(shown(open, now)).toEqual({ 'Tenant 1': 'Ana Ruiz' });
    expect(drawn(open.items)).toEqual(drawn(content.items));
    expect(open1(now, open)).toEqual(['Tenant 3']);
  });

  it('is not moved onto a line it does not sit on when the lines are evened at the next edit', () => {
    // Bound to the third row's blank, though written on the second row's line.
    const stray: TextItem = { ...second, fieldId: byLabel(rows, 'Tenant 3').id };
    expect(evenLines([stray], rows, () => 612)).toEqual([stray]);
    // On its own line it is laid out as before: a size the rules do not write is put right.
    const small: TextItem = { ...second, fontSize: 9 };
    expect(evenLines([small], rows, () => 612)).not.toEqual([small]);
  });
});

describe('a signature whose line is no longer found', () => {
  // A signature line, then the printed name and title lines a line apart, their rules starting in one column.
  const sheet = (rows: [string, number][]): Field[] =>
    detectFields([
      pageOf(
        rows.map(([caption, y]) => word(caption, 36, y)),
        rows.map(([, y]) => rule(110, 300, y + 1)),
      ),
    ]).fields;
  const all = sheet([
    ['Signature:', 100],
    ['Printed name:', 114],
    ['Title:', 128],
  ]);
  const lost = sheet([
    ['Printed name:', 114],
    ['Title:', 128],
  ]);
  const sign = { ...inkForField(byLabel(all, 'Signature'), INK, 'signature'), id: 'sign' };

  it('is tied to no blank, not to the line under it, and is its line’s again in a session that finds it (stored with places)', () => {
    const open = rebind(withPlaces({ items: [sign], formValues: {} }, all), lost);
    expect(lost.map((f) => f.id)).not.toContain(open.items[0].fieldId);
    expect(drawn(open.items)).toEqual(drawn([sign]));
    expect(open1(lost, open)).toEqual(lost.map((f) => f.label));
    expect(rebind(withPlaces(open, lost), all).items[0].fieldId).toBe(sign.fieldId);
  });

  it('is tied to no blank, not to the line under it, in a document stored before places were kept', () => {
    const open = rebind({ items: [sign], formValues: {} }, lost);
    expect(lost.map((f) => f.id)).not.toContain(open.items[0].fieldId);
    expect(open1(lost, open)).toEqual(lost.map((f) => f.label));
  });

  it('is tied to no blank where the blank under it is a tall box that reaches up to its line', () => {
    // The boxes and baselines detection reads for the IRS W-8BEN's signature, date and printed-name lines.
    const date = read('p0-r0', 'Date', [431.75, 700, 144.5, 19.5], 718.002, 'date');
    const signature = read('p0-r1', 'Signature', [107.75, 700, 317.3, 19.5], 718.003, 'signature');
    const name = (id: string) => read(id, 'Name', [107.75, 724, 317.3, 19.5], 742.001, 'fullName');
    const ink = { ...inkForField(signature, INK, 'signature'), id: 'sign' };
    const now = [date, name('p0-r1')];
    for (const content of [withPlaces({ items: [ink], formValues: {} }, [date, signature, name('p0-r2')]), { items: [ink], formValues: {} }]) {
      const open = rebind(content, now);
      expect(now.map((f) => f.id)).not.toContain(open.items[0].fieldId);
      expect(open1(now, open)).toEqual(['Date', 'Name']);
    }
  });

  it('stays with its own line where a later reading puts that line a few points lower (stored before places were kept)', () => {
    const lower = all.map((f) => ({ ...f, rect: { ...f.rect, y: f.rect.y + 5 }, baseline: f.baseline + 5 }));
    expect(rebind({ items: [sign], formValues: {} }, lower)).toEqual({ items: [sign], formValues: {} });
  });
});

describe('an answer nudged by hand, stored with places', () => {
  it('stays on the half it sits on when its blank is read as two', () => {
    const nudged = (c: Content): Content => ({ ...c, items: c.items.map((it) => (it.id === 'name' ? { ...(it as TextItem), y: (it as TextItem).y - 1, placed: 'user' as const } : it)) });
    // The second half is the larger; the name starts in the first.
    const after = split(before, 'Name', 160);
    const [first, rest] = [byLabel(after, 'Name'), byLabel(after, 'Name (2)')];
    expect(rest.rect.w).toBeGreaterThan(first.rect.w);
    const open = rebind(withPlaces(nudged(filled(before)), before), after);
    expect(open.items.find((it) => it.id === 'name')!.fieldId).toBe(first.id);
    expect(open1(after, open)).toEqual(['Name (2)']);
  });
});

describe('text typed loose over an empty blank', () => {
  /** Typed with the Text tool a few points from where the blank's own answer would start. */
  const loose = (label: string, text: string, id: string, more: Partial<TextItem> = {}): TextItem => {
    const { fieldId: _none, ...it } = textsForField(byLabel(before, label), text)[0];
    return { ...it, id, x: it.x + 5, y: it.y - 1.5, fontSize: 11, ...more };
  };

  it('counts as that blank’s answer when the document is opened again, and stays where it is', () => {
    const own: Content = { items: [loose('Name', 'Jordan Ellison', 'n'), loose('Phone', '512-555-0100', 'p')], formValues: {} };
    for (const content of [own, withPlaces(own, before)]) {
      const open = relayout(content, before);
      expect(shown(open, before)).toEqual({ Name: 'Jordan Ellison', Phone: '512-555-0100' });
      expect(drawn(open.items)).toEqual(drawn(own.items));
      expect(open1(before, open)).toEqual(['Email', 'Signature', 'Date']);
    }
  });

  it('takes its blank out of those left empty on purpose', () => {
    const own: Content = { items: [loose('Email', 'jordan@example.com', 'e')], formValues: {}, skipped: [byLabel(before, 'Email').id, byLabel(before, 'No').id] };
    for (const content of [own, withPlaces(own, before)]) {
      const open = relayout(content, before);
      expect(shown(open, before)).toEqual({ Email: 'jordan@example.com' });
      expect(skippedLabels(open, before)).toEqual(['No']);
    }
  });

  it('stays loose when it was placed by hand, breaks over lines, or its blank already has an answer', () => {
    const answered = { ...textsForField(byLabel(before, 'Phone'), '512-555-0100')[0], id: 'phone' };
    const own: Content = {
      items: [loose('Name', 'Jordan Ellison', 'n', { placed: 'user' }), answered, loose('Phone', 'mobile', 'p'), loose('Email', 'jordan@example.com\nwork', 'e')],
      formValues: {},
    };
    const open = relayout(own, before);
    expect(open).toBe(own);
  });

  it('stays loose, at the size it was typed, where it runs on past its blank’s end', () => {
    const [name, phone] = [byLabel(before, 'Name'), byLabel(before, 'Phone')];
    // Begun on the last points of the name line, running on over the paper after it; and begun a third of the way
    // along the phone line, longer than what is left of it.
    const end = loose('Name', 'see addendum B, page 2', 'n', { x: name.rect.x + name.rect.w - 8 });
    const along = loose('Phone', '512-555-0100 or 512-555-0199 evenings', 'p', { x: phone.rect.x + phone.rect.w / 3 });
    const own: Content = { items: [end, along], formValues: {} };
    for (const content of [own, withPlaces(own, before)]) {
      const open = relayout(content, before);
      expect(shown(open, before)).toEqual({});
      // Written into the PDF as typed: an answer too long for its blank is made smaller, the person's own text is not.
      expect(printedItems(open.items, before, () => 612).map((it) => (it as TextItem).fontSize)).toEqual([11, 11]);
    }
    // Begun where it ends with the line, the remark is the name blank's answer.
    const inside = { ...end, x: name.rect.x + name.rect.w - textWidth(end.text, 11) };
    expect(shown(relayout({ items: [inside], formValues: {} }, before), before)).toEqual({ Name: 'see addendum B, page 2' });
  });

  it('goes to the blank it fits closest where it lies in two', () => {
    const name = byLabel(before, 'Name');
    const over: Field = { ...name, id: 'p0-r9', label: 'Name (over)', rect: { ...name.rect, y: name.rect.y - 6 }, baseline: name.baseline - 6 };
    const fields = [...before, over];
    const own: Content = { items: [loose('Name', 'Jordan Ellison', 'n')], formValues: {} };
    expect(shown(relayout(own, fields), fields)).toEqual({ Name: 'Jordan Ellison' });
  });

  it('never counts for the line under the one it was typed on, where lines stand close', () => {
    // "Name:" over "Address:", 12 points apart: the address line starts further right, and its box reaches up to
    // two points under the name line.
    const name = word('Name:', 36, 100);
    const address = word('Address:', 36, 112);
    const fields = detectFields([pageOf([name, address], [rule(endOf(name) + 6, 400, 101), rule(endOf(address) + 6, 400, 113)])]).fields;
    const [nameF, addressF] = [byLabel(fields, 'Name'), byLabel(fields, 'Address')];
    expect(addressF.rect.y).toBeLessThan(nameF.baseline + 4);
    // Typed with the Text tool a little in from the label, the baseline 4 and 4.3 points under the name line's:
    // where a tap on the rule puts it.
    const typed = (base: number): Content => ({ items: [{ id: 'n', type: 'text', page: 0, x: nameF.rect.x + 30, y: base - 11 * 0.9, fontSize: 11, text: 'Avery Stone' }], formValues: {} });
    for (const content of [typed(nameF.baseline + 4), withPlaces(typed(nameF.baseline + 4), fields)]) {
      const open = relayout(content, fields);
      expect(shown(open, fields)).toEqual({ Name: 'Avery Stone' });
      expect(open1(fields, open)).toEqual(['Address']);
    }
    // Further under the name line than its box reaches: no blank's answer, so both are asked.
    const open = relayout(typed(nameF.baseline + 4.3), fields);
    expect(shown(open, fields)).toEqual({});
    expect(open1(fields, open)).toEqual(['Name', 'Address']);
  });

  it('counts for the blank it starts at where two blanks on one line meet', () => {
    const blank = (id: string, label: string, x: number, w: number): Field => ({ id, page: 0, rect: { x, y: 90, w, h: 12 }, baseline: 100, fontSize: 10, kind: 'unknown', label, confidence: 'none', source: 'line' });
    const fields = [blank('p0-r0', 'City', 70, 130), blank('p0-r1', 'State', 196, 104)];
    // Begun two points before the state blank, where the city blank's last points reach too.
    const typed: Content = { items: [{ id: 's', type: 'text', page: 0, x: 194, y: 99 - 11 * 0.9, fontSize: 11, text: 'TX' }], formValues: {} };
    expect(shown(relayout(typed, fields), fields)).toEqual({ State: 'TX' });
  });
});

describe('a session that does not find a document’s blanks', () => {
  const note: Item = { id: 'note', type: 'text', page: 0, x: 400, y: 500, fontSize: 11, text: 'call back' };
  /** The document as stored after one edit in a session that found only `fields`. */
  const editedIn = (content: Content, fields: Field[]): Content => {
    const open = relayout(content, fields);
    return withPlaces({ ...open, items: [...open.items, note] }, fields);
  };

  it('loses no answer and no blank left empty when a later session finds them again', () => {
    for (const content of [stored, legacy]) {
      // Reading a scan failed: the document opened without blanks, and a note was typed.
      const during = relayout(content, []);
      expect(drawn(during.items)).toEqual(drawn(content.items));
      const again = relayout(editedIn(content, []), before);
      expect(shown(again, before)).toEqual(expected);
      expect(skippedLabels(again, before)).toEqual(['Email', 'No']);
      expect(drawn(again.items)).toEqual(drawn([...content.items, note]));
    }
  });

  it('keeps what stands on the lines one session misses for the next, and hides no other blank meanwhile', () => {
    // Neither the email line nor the signature line is read: the blanks after them are numbered anew.
    const fewer = renumber(before.filter((f) => f.label !== 'Email' && f.label !== 'Signature'));
    const during = relayout(stored, fewer);
    const { Signature: _unread, ...read } = expected;
    expect(shown(during, fewer)).toEqual(read);
    expect(drawn(during.items)).toEqual(drawn(stored.items));
    // Every blank this session reads is answered or left empty as before, and none is hidden by a mark that is not its own.
    expect(open1(fewer, during)).toEqual([]);
    expect(during.skipped!.filter((id) => fewer.some((f) => f.id === id)).map((id) => fewer.find((f) => f.id === id)!.label)).toEqual(['No']);
    const again = relayout(editedIn(stored, fewer), before);
    expect(shown(again, before)).toEqual(expected);
    expect(skippedLabels(again, before)).toEqual(['Email', 'No']);
    expect(drawn(again.items)).toEqual(drawn([...stored.items, note]));
    // Stored before places were kept: the signature is found again where it sits.
    expect(shown(relayout(editedIn(legacy, fewer), before), before)).toEqual(expected);
  });
});

describe('a stored document changed by a build that does not keep places', () => {
  it('keeps a blank left empty there', () => {
    const date = byLabel(before, 'Date');
    const undated = filled(before);
    const mine = withPlaces({ ...undated, items: undated.items.filter((it) => it.id !== 'date') }, before);
    // The other build adds the mark and hands the stored places on as they were.
    const theirs: Content = { ...mine, skipped: [...mine.skipped!, date.id] };
    const open = rebind(theirs, before);
    expect(skippedLabels(open, before)).toEqual(['Date', 'Email', 'No']);
    const { Date: _left, ...rest } = expected;
    expect(shown(open, before)).toEqual(rest);
  });

  it('reads no stored place once a page was deleted there, which numbers the blanks after it anew', () => {
    // A sheet with one line more in front of the form.
    const front = form({ top: true });
    const second = onPage(before, 1);
    const f = (label: string) => byLabel(second, label);
    const name = { ...textsForField(f('Name'), 'Jordan Ellison')[0], id: 'name' };
    const phone = textsForField(f('Phone'), '512-555-0100')[0];
    const mine = withPlaces(
      {
        // The phone number nudged three points right by hand.
        items: [name, { ...phone, id: 'phone', x: phone.x + 3, placed: 'user' }],
        formValues: {},
        skipped: [byLabel(front, 'Name').id, f('Email').id],
      },
      [...front, ...second],
    );
    // The other build deletes the first page: items and marks move to page 1 under its ids, the places stay.
    const down = (id: string) => id.replace(/^p1-/, 'p0-');
    const theirs: Content = {
      ...mine,
      items: mine.items.map((it) => ({ ...it, page: 0, fieldId: down(it.fieldId!) }) as Item),
      skipped: mine.skipped!.filter((id) => id.startsWith('p1-')).map(down),
    };
    const open = relayout(theirs, before);
    expect(shown(open, before)).toEqual({ Name: 'Jordan Ellison', Phone: '512-555-0100' });
    expect(skippedLabels(open, before)).toEqual(['Email']);
    expect(open1(before, open)).toEqual(['Signature', 'Date']);
  });
});

describe('how near an answer must be to a blank to be its answer', () => {
  const row = (id: string, y: number, x = 70, w = 230): Field => ({ id, page: 0, rect: { x, y, w, h: 12 }, baseline: y + 10, fontSize: 10, kind: 'unknown', label: id, confidence: 'none', source: 'line' });
  /** An answer written into `f` as the app writes it: two points in, its baseline a point over the blank's. */
  const on = (id: string, f: Field, fieldId: string, dx = 0): TextItem => ({ id, type: 'text', page: 0, x: f.rect.x + 2 + dx, y: f.baseline - 1 - 9, fontSize: 10, text: id, fieldId });
  const boundTo = (c: Content) => Object.fromEntries(c.items.map((it) => [it.id, it.fieldId ?? null]));
  const name = row('p0-r0', 100);
  const phone = row('p0-r1', 130);
  /** Stored before places were kept, when the two blanks were numbered p0-r4 and p0-r5. */
  const old: Content = { items: [on('a', name, 'p0-r4'), on('b', phone, 'p0-r5')], formValues: {} };

  it('keeps a tick dragged to the foot of a large checkbox with that checkbox, in a document stored before places were kept', () => {
    const square: Field = { id: 'p0-c0', page: 0, rect: { x: 100, y: 100, w: 20, h: 20 }, baseline: 118, fontSize: 10, kind: 'check', label: 'Yes', confidence: 'none', source: 'box' };
    const tick = { ...checkForField(square), id: 'tick' };
    const dragged: Content = { items: [{ ...tick, y: tick.y + 10 }], formValues: {} };
    expect(rebind(dragged, [square])).toBe(dragged);
  });

  it('keeps a tick nudged a few points off a small checkbox with that checkbox, in a document stored before places were kept', () => {
    // Boxes like the W-9's: 8 points, one under the other 13.3 points apart. A tick dragged 7 points down has its
    // middle below its box, nearer the box under it than where the app puts a tick in either.
    const small = (id: string, y: number): Field => ({ id, page: 0, rect: { x: 100, y, w: 8, h: 8 }, baseline: y + 8, fontSize: 8, kind: 'check', label: id, confidence: 'none', source: 'box' });
    const upper = small('p0-c0', 200);
    const lower = small('p0-c1', 213.3);
    const tick = { ...checkForField(upper), id: 'tick' };
    for (const [dx, dy] of [
      [0, 7],
      [0, -7],
      [5, 7],
    ]) {
      const nudged: Content = { items: [{ ...tick, x: tick.x + dx, y: tick.y + dy }], formValues: {} };
      expect(rebind(nudged, [upper])).toBe(nudged);
      expect(rebind(nudged, [upper, lower])).toBe(nudged);
    }
    // Grown from its corner, its middle moves down and right off where the app puts it.
    const grown: Content = { items: [{ ...tick, size: 22 }], formValues: {} };
    expect(rebind(grown, [upper, lower])).toBe(grown);
  });

  it('binds an answer stored without a place that starts a few points short of where its blank now does', () => {
    // Every blank now starts 11 points further right: each answer starts 3 points short of where its blank takes writing.
    const near = [name, phone].map((f) => ({ ...f, rect: { ...f.rect, x: f.rect.x + 11 } }));
    expect(boundTo(rebind(old, near))).toEqual({ a: 'p0-r0', b: 'p0-r1' });
  });

  it('binds it to no blank when it starts further off than that, and leaves it as it is', () => {
    // 20 points: 12 short, out of reach. The answers stay on the page under ids no blank carries now.
    const far = [name, phone].map((f) => ({ ...f, rect: { ...f.rect, x: f.rect.x + 20 } }));
    expect(rebind(old, far)).toBe(old);
    // An id another blank carries now is taken off instead: it would say the answer is that blank's.
    const taken: Content = { items: [on('a', name, 'p0-r1')], formValues: {} };
    expect(boundTo(rebind(taken, far))).toEqual({ a: null });
  });

  it('binds an answer to the blank at its stored place where two blanks now lie over each other, not to the one it sits closer to', () => {
    const upper = row('p0-r0', 83);
    const lower = row('p0-r1', 90);
    // Written 3 points over the lower blank's writing line and 4 under the upper one's; stored on the upper one, then numbered p0-r7.
    const answer: TextItem = { id: 'a', type: 'text', page: 0, x: 72, y: 96 - 9, fontSize: 10, text: 'a', fieldId: 'p0-r7' };
    const plain: Content = { items: [answer], formValues: {} };
    const placed: Content = { ...plain, places: { 'p0-r7': placeOf(upper) }, placesFor: stampOf(plain) };
    expect(likeness(placeOf(upper), lower)).toBeNull();
    expect(boundTo(rebind(placed, [upper, lower]))).toEqual({ a: 'p0-r0' });
    // Without a stored place it goes to the blank it sits closest to.
    expect(boundTo(rebind(plain, [upper, lower]))).toEqual({ a: 'p0-r1' });
  });

  it('gives a blank to the answers of one stored id only: of two blanks now read as one, the nearer answer keeps it', () => {
    const whole = row('p0-r0', 100);
    // Stored when the line was read as two blanks, p0-r0 and p0-r1; both answers now sit on the one blank.
    const two: Content = { items: [on('left', whole, 'p0-r0'), on('right', whole, 'p0-r1', 120)], formValues: {} };
    // The other keeps its id, which no blank carries now.
    expect(boundTo(rebind(two, [whole]))).toEqual({ left: 'p0-r0', right: 'p0-r1' });
    expect(boundTo(rebind({ ...two, items: [...two.items].reverse() }, [whole]))).toEqual({ left: 'p0-r0', right: 'p0-r1' });
  });

  it('no longer counts a blank as left empty once an answer is bound to it', () => {
    const email = row('p0-r2', 160);
    const kept = withPlaces({ items: [on('a', email, 'p0-r2')], formValues: {}, skipped: ['p0-r2'] }, [email]);
    expect(rebind(kept, [email]).skipped).toEqual([]);
  });

  it('binds each answer to the row it is written on where rows stand so close that an answer fits both', () => {
    const rows = [row('p0-r0', 100), row('p0-r1', 110)];
    // Stored when a blank above them still counted: ids one higher than now.
    const close: Content = { items: [on('first', rows[0], 'p0-r1'), on('second', rows[1], 'p0-r2')], formValues: {} };
    expect(boundTo(rebind(close, rows))).toEqual({ first: 'p0-r0', second: 'p0-r1' });
  });
});

describe('two copies edited at once on devices that read the page differently, merged', () => {
  const lines: [string, number, number, number][] = [
    ['Name:', 36, 100, 300],
    ['Phone:', 36, 130, 300],
    ['Email:', 36, 160, 300],
    ['Address:', 36, 190, 400],
    ['City:', 36, 220, 300],
    ['ZIP:', 36, 250, 300],
  ];
  const all = ruled(lines);
  /** The page as a device reads it that misses one line: the lines after it numbered one lower. */
  const missing = (caption: string) => ruled(lines.filter(([c]) => c !== `${caption}:`));
  const at = (fields: Field[], caption: string) => fields.find((f) => f.caption === caption)!;
  const answer = (fields: Field[], caption: string, text: string, id: string): Item => ({ ...textsForField(at(fields, caption), text)[0], id });
  /** A session on a device that reads `fields`: the stored copy opened, `add` answered, `skip` left empty, stored again. */
  const session = (stored: Content, fields: Field[], add: Item[], skip: string[] = []): Content => {
    const open = relayout(stored, fields);
    const skipped = [...(open.skipped ?? []), ...skip.map((c) => at(fields, c).id)];
    return withPlaces({ ...open, items: [...open.items, ...add], ...(skipped.length && { skipped }) }, fields);
  };
  const doc = (content: Content, updatedAt: number): SyncDoc => ({ id: 'd', name: 'D.pdf', pages: 1, createdAt: 1, updatedAt, filled: 0, signed: false, pdf: 'a'.repeat(64), content });
  /** Merged on either device, in either order of saving: what a session that finds every blank opens. */
  const everyMerge = (base: Content, x: Content, y: Content): Content[] =>
    [
      [2, 3],
      [3, 2],
    ].flatMap(([xAt, yAt]) => [mergeDocs(baseOf(doc(base, 1)), doc(x, xAt), doc(y, yAt)), mergeDocs(baseOf(doc(base, 1)), doc(y, yAt), doc(x, xAt))].map((m) => relayout(m.content, all)));
  const label = (caption: string) => at(all, caption).label;

  it('keeps every answer where one device misses a line the other answered', () => {
    const noEmail = missing('Email');
    const first = withPlaces({ items: [answer(all, 'Name', 'Jordan Ellison', 'name'), answer(all, 'Email', 'jordan@example.com', 'mail')], formValues: {} }, all);
    const base = session(first, noEmail, [answer(noEmail, 'City', 'Austin', 'city')]);
    // The device that misses the email line answers the address line, which it numbers as the other numbers Email.
    const x = session(base, noEmail, [answer(noEmail, 'Address', '12 Oak Street', 'addr')]);
    const y = session(base, all, [answer(all, 'Phone', '512-555-0100', 'phone')]);
    for (const open of everyMerge(base, x, y)) {
      expect(shown(open, all)).toEqual({ [label('Name')]: 'Jordan Ellison', [label('Phone')]: '512-555-0100', [label('Email')]: 'jordan@example.com', [label('Address')]: '12 Oak Street', [label('City')]: 'Austin' });
    }
    // The same with the address nudged by hand: it is found by the place stored for it, not by where it sits.
    const nudged = { ...answer(noEmail, 'Address', '12 Oak Street', 'addr'), placed: 'user' } as TextItem;
    const moved = session(base, noEmail, [{ ...nudged, x: nudged.x + 3 }]);
    for (const open of everyMerge(base, moved, y)) {
      expect(shown(open, all)).toEqual({ [label('Name')]: 'Jordan Ellison', [label('Phone')]: '512-555-0100', [label('Email')]: 'jordan@example.com', [label('Address')]: '12 Oak Street', [label('City')]: 'Austin' });
    }
  });

  it('keeps both blanks left empty where each device leaves one empty under the same number', () => {
    const noEmail = missing('Email');
    const first = withPlaces({ items: [answer(all, 'Name', 'Jordan Ellison', 'name')], formValues: {} }, all);
    // The address line for one device, the email line for the other.
    const x = session(first, noEmail, [], ['Address']);
    const y = session(first, all, [], ['Email']);
    expect(x.skipped).toEqual(y.skipped);
    for (const open of everyMerge(first, x, y)) expect(skippedLabels(open, all)).toEqual([label('Email'), label('Address')].sort());
  });

  it('keeps every answer where each device misses a different line and keeps its answer aside under the same name', () => {
    const first = withPlaces({ items: [answer(all, 'Name', 'Jordan Ellison', 'name'), answer(all, 'Email', 'jordan@example.com', 'mail'), answer(all, 'City', 'Austin', 'city')], formValues: {} }, all);
    const [noEmail, noCity] = [missing('Email'), missing('City')];
    const x = session(first, noEmail, [answer(noEmail, 'Address', '12 Oak Street', 'addr')]);
    const y = session(first, noCity, [answer(noCity, 'Phone', '512-555-0100', 'phone')]);
    expect(x.items.find((it) => it.id === 'mail')!.fieldId).toBe(y.items.find((it) => it.id === 'city')!.fieldId);
    for (const open of everyMerge(first, x, y)) {
      expect(shown(open, all)).toEqual({ [label('Name')]: 'Jordan Ellison', [label('Phone')]: '512-555-0100', [label('Email')]: 'jordan@example.com', [label('Address')]: '12 Oak Street', [label('City')]: 'Austin' });
    }
  });

  it('keeps a blank left empty on one device apart from the answer the other gives a blank of the same number', () => {
    const noEmail = missing('Email');
    const first = withPlaces({ items: [answer(all, 'Name', 'Jordan Ellison', 'name'), answer(all, 'Email', 'jordan@example.com', 'mail')], formValues: {} }, all);
    const base = session(first, noEmail, [answer(noEmail, 'City', 'Austin', 'city')]);
    const x = session(base, noEmail, [], ['Address']);
    const y = session(base, all, [answer(all, 'Phone', '512-555-0100', 'phone')]);
    for (const open of everyMerge(base, x, y)) {
      expect(shown(open, all)).toEqual({ [label('Name')]: 'Jordan Ellison', [label('Phone')]: '512-555-0100', [label('Email')]: 'jordan@example.com', [label('City')]: 'Austin' });
      expect(skippedLabels(open, all)).toEqual([label('Address')]);
    }
  });

  it('keeps only the later answer where both devices answer one blank under different numbers', () => {
    const noEmail = missing('Email');
    const first = withPlaces({ items: [answer(all, 'Name', 'Jordan Ellison', 'name')], formValues: {} }, all);
    const x = session(first, noEmail, [answer(noEmail, 'City', 'Austin', 'x-city')]);
    const y = session(first, all, [answer(all, 'City', 'Dallas', 'y-city')]);
    expect(at(noEmail, 'City').id).not.toBe(at(all, 'City').id);
    // The first two merges have the other device's copy saved later, the last two this one's.
    everyMerge(first, x, y).forEach((open, n) => {
      expect(shown(open, all)).toEqual({ [label('Name')]: 'Jordan Ellison', [label('City')]: n < 2 ? 'Dallas' : 'Austin' });
      expect(open.items).toHaveLength(2);
    });
  });
});

describe('two stored copies merged, one of them stored before places were kept', () => {
  it('keeps a blank left empty on that copy when the merged document is opened', () => {
    const fields = ruled([
      ['Name:', 36, 100, 300],
      ['Phone:', 36, 130, 300],
      ['Email:', 36, 160, 300],
      ['Fax:', 36, 190, 300],
    ]);
    const f = (caption: string) => fields.find((x) => x.caption === caption)!;
    const doc = (updatedAt: number, content: Content): SyncDoc => ({ id: 'd', name: 'D.pdf', pages: 1, createdAt: 1, updatedAt, filled: 0, signed: false, pdf: 'a'.repeat(64), content });
    const base = baseOf(doc(1, { items: [], formValues: {} }));
    // This device: Phone answered. The other, on a build that keeps no places: Fax left empty.
    const local = doc(3, withPlaces({ items: [{ ...textsForField(f('Phone'), '512-555-0100')[0], id: 'phone' }], formValues: {} }, fields));
    const remote = doc(2, { items: [], formValues: {}, skipped: [f('Fax').id] });
    const merged = mergeDocs(base, local, remote).content;
    expect(merged.skipped).toEqual([f('Fax').id]);
    const open = relayout(merged, fields);
    expect(open.skipped).toEqual([f('Fax').id]);
    expect(openBlanks({ fields, items: open.items, skipped: open.skipped, isOthers: () => false }).map((b) => fields.find((x) => x.id === b.id)!.caption)).toEqual(['Name', 'Email']);
  });
});

describe('two stored copies of different files, merged', () => {
  // A sheet with one line more in front of the form. The other device deletes that sheet while a note is typed here.
  const front = form({ top: true });
  const second = onPage(before, 1);
  const both = [...front, ...second];
  const f = (label: string) => byLabel(second, label);
  const phone = textsForField(f('Phone'), '512-555-0100')[0];
  /** As this build stores it: the name typed, the phone number nudged three points right by hand, a line of the first sheet and the email line left empty. */
  const base = withPlaces(
    { items: [{ ...textsForField(f('Name'), 'Jordan Ellison')[0], id: 'name' }, { ...phone, id: 'phone', x: phone.x + 3, placed: 'user' }], formValues: {}, skipped: [byLabel(front, 'Name').id, f('Email').id] },
    both,
  );
  const down = (id: string) => id.replace(/^p1-/, 'p0-');
  /** The first page deleted: items and marks move to page 1 under its ids. */
  const deleted = (c: Content): Content => ({
    items: c.items.map((it) => ({ ...it, page: 0, fieldId: down(it.fieldId!) }) as Item),
    formValues: c.formValues,
    skipped: c.skipped!.filter((id) => id.startsWith('p1-')).map(down),
  });
  const doc = (content: Content, updatedAt: number, pdf: string, pages: number): SyncDoc => ({ id: 'd', name: 'a.pdf', pages, createdAt: 1, updatedAt, filled: 2, signed: false, pdf: pdf.repeat(64), content });
  const note: TextItem = { id: 'note', type: 'text', page: 0, x: 300, y: 400, fontSize: 10, text: 'call first' };
  const here = withPlaces({ ...rebind(base, both), items: [...rebind(base, both).items, note] }, both);
  const mergedWith = (there: Content) => mergeDocs(baseOf(doc(base, 1, 'a', 2)), doc(here, 2, 'a', 2), doc(there, 3, 'b', 1));
  const asFilled = (merged: SyncDoc) => {
    expect(merged.pages).toBe(1);
    const open = relayout(merged.content, before);
    expect(shown(open, before)).toEqual({ Name: 'Jordan Ellison', Phone: '512-555-0100' });
    expect(skippedLabels(open, before)).toEqual(['Email']);
    expect(open1(before, open)).toEqual(['Signature', 'Date']);
  };

  it('borrow no place from the copy whose file is not kept, where the other build handed the stored places on', () => {
    // A build that keeps no places hands them on as they were, told on the file with the sheet in front.
    asFilled(mergedWith({ ...base, ...deleted(base) }));
  });

  it('borrow no place from the copy whose file is not kept, where the other build dropped the stored places', () => {
    asFilled(mergedWith(deleted(base)));
  });

  it('keep the places of the copy whose file is kept', () => {
    // The other device runs this build: its page edit stores the places of the blanks on the pages left.
    const there = withPlaces(deleted(base), before);
    const merged = mergedWith(there);
    expect(Object.keys(merged.content.places ?? {}).sort()).toEqual(Object.keys(there.places!).sort());
    asFilled(merged);
  });
});
