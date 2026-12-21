/**
 * Drawn-line lease applications, on synthetic page text: a symbol font's raw checkbox code, underscores
 * typed on a ruled row, answers already typed on a line, rows set aside for the landlord or an office,
 * whose a signature or initials line is, a blank run on near the page's edge, and the step titles that tell
 * repeated blanks apart (numbered rows, blocks named by their own words, Yes / No boxes by their question,
 * "to" by what it goes on from, twins by the part of the document they are in).
 */
import { describe, expect, it } from 'vitest';
import { isOthersFor, ownerOf, planAutofill } from '../src/engine/autofill';
import { batchTargets } from '../src/engine/batch';
import { calmCaps } from '../src/engine/classify';
import { detectFields, type PageText } from '../src/engine/detect';
import { EMPTY_PROFILE } from '../src/engine/profile';
import { nounOf } from '../src/engine/ruleWords';
import { buildSegments } from '../src/engine/textModel';
import type { Field, RawTextItem, Rules } from '../src/engine/types';
import { sendCandidates } from '../src/sign/blanks';
import { calmSection, guideSteps, stepTitle } from '../src/ui/guideSteps';
import { box, endOf, pageOf, rule, word } from './fixtures/pageText';

const detect = (page: PageText) => detectFields([page]).fields;
const titled = (fields: Field[]) => fields.map((f) => stepTitle(f, fields));
/** The titles of one row's blanks, each told apart from every blank on the page. */
const titledOn = (fields: Field[], y: number) => onRow(fields, y).map((f) => stepTitle(f, fields));
const onRow = (fields: Field[], y: number) => fields.filter((f) => Math.abs(f.baseline - y) < 4).sort((a, b) => a.rect.x - b.rect.x);
/** A run set in another font: a symbol font, or the type an answer was filled in with. */
const inFont = (item: RawTextItem, fontName: string, width = item.width): RawTextItem => ({ ...item, fontName, width });
/** A caption with a drawn line after it, ending at x2. */
const line = (caption: string, x: number, y: number, x2: number, size = 10) => {
  const w = word(caption, x, y, size);
  return { word: w, rule: rule(endOf(w) + 4, x2, y + 1) };
};
/** Lines and other words as one page. */
const page = (lines: ReturnType<typeof line>[], words: RawTextItem[] = [], extra: Rules['h'] = [], boxes = [] as ReturnType<typeof box>[]) =>
  pageOf([...lines.map((l) => l.word), ...words], [...lines.map((l) => l.rule), ...extra], boxes);

describe('a symbol font’s raw codes', () => {
  it('reads its checkbox code as a box and every other code as a space', () => {
    const items = [
      inFont(word('\u0089', 36, 100), 'Sym', 8),
      word('Yes', 48, 100),
      inFont(word('\u0089', 80, 100), 'Sym', 8),
      word('No', 92, 100),
      word('Pets', 36, 130),
      inFont(word('\u0003', 58, 130), 'Sym', 2.8),
      word('allowed', 62, 130),
    ];
    const text = buildSegments(items).map((s) => s.text).join('|');
    expect(text).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(text).toContain('\u2610');
    const checks = detect(pageOf(items)).filter((f) => f.kind === 'check');
    expect(checks.map((f) => f.caption ?? f.label)).toEqual(['Yes', 'No']);
  });

  it('leaves a code that is no box’s width a space', () => {
    // As wide as a whole em: an empty glyph, not the font's checkbox.
    const items = [inFont(word('\u0089', 36, 100), 'Sym', 10), word('Yes', 50, 100)];
    expect(buildSegments(items).map((s) => s.text).join('')).not.toContain('\u2610');
  });
});

describe('underscores typed on a ruled row', () => {
  it('make one blank of the rule’s free stretch, up to the next caption', () => {
    const cap = word('Emergency Contact: ________', 36, 100);
    const phone = line('Phone:', 400, 100, 576);
    const fields = detect(page([phone], [cap], [rule(36 + 95, 395, 101)]));
    const row = onRow(fields, 100);
    expect(row.map((f) => f.caption)).toEqual(['Emergency Contact', 'Phone']);
    expect(row[0].rect.x + row[0].rect.w).toBeGreaterThan(380);
    expect(row[0].rect.x + row[0].rect.w).toBeLessThanOrEqual(400);
  });

  it('end where the ruled row ends, however much room is after it', () => {
    const cap = word('Name: ______', 36, 100);
    const fields = detect(pageOf([cap], [rule(30, endOf(cap) + 40, 101)]));
    expect(fields).toHaveLength(1);
    expect(fields[0].rect.x + fields[0].rect.w).toBeCloseTo(endOf(cap) + 40, 0);
  });
});

describe('answers already typed on a line', () => {
  const name = word('Name:', 36, 100);
  const typed = inFont(word('Jane Q Public', endOf(name) + 60, 99, 12), 'Typed');

  it('leave one blank over the whole line, marked filled, and never name it', () => {
    const fields = detect(pageOf([name, typed], [rule(endOf(name) + 4, 400, 101)]));
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ caption: 'Name', filled: true });
    expect(fields[0].rect.x + fields[0].rect.w).toBeCloseTo(400, 0);
    expect(titled(fields)).toEqual(['Name']);
  });

  it('are not typing when their type prints the form elsewhere too', () => {
    // The same type sets a heading off the line ("OMB No. 1545" on a header rule is printed).
    const heading = inFont(word('Rental Application', 36, 60, 12), 'Typed');
    const fields = detect(pageOf([heading, name, typed], [rule(endOf(name) + 4, 400, 101)]));
    expect(fields.some((f) => f.filled)).toBe(false);
  });
});

describe('rows set aside for someone else', () => {
  it('leaves the rows under "FOR OFFICE USE ONLY" out of the steps, the fill-in and batch filling', () => {
    const own = line('Applicant Name:', 36, 100, 400);
    const head = word('FOR OFFICE USE ONLY', 36, 160, 11);
    const by = line('Approved by:', 36, 190, 400);
    const on = line('Date approved:', 36, 220, 400);
    const { fields, blocks } = detectFields([page([own, by, on], [head])]);
    expect(onRow(fields, 100)[0].otherParty).toBeFalsy();
    const set = [...onRow(fields, 190), ...onRow(fields, 220)];
    expect(set).toHaveLength(2);
    for (const f of set) {
      expect(f.otherParty).toBe(true);
      expect(ownerOf(f, blocks, EMPTY_PROFILE)).toBe('other');
    }
    expect(guideSteps({ fields, items: [], isOthers: isOthersFor(blocks, EMPTY_PROFILE) }).map((f) => f.baseline)).toEqual([onRow(fields, 100)[0].baseline]);
    expect(batchTargets(fields, []).flatMap((t) => t.fields.map((f) => f.id))).not.toContain(set[0].id);
  });

  it('gives a receipt stamp to whoever receives the form', () => {
    const fields = detect(pageOf([word('Received on ______________ (date) at __________ (time)', 36, 100)]));
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.every((f) => f.otherParty)).toBe(true);
  });

  it('reads a lead-in set on two rows, "Or signed for Landlord …:", as the landlord’s block', () => {
    const first = word('Or signed for Landlord under written property management', 36, 300);
    const second = word('agreement or power of attorney:', 36, 312);
    const by = line('By:', 36, 330, 300);
    const printed = line('Printed Name:', 36, 350, 300);
    const fields = detect(page([by, printed], [first, second]));
    const block = [...onRow(fields, 330), ...onRow(fields, 350)];
    expect(block.map((f) => f.kind)).toEqual(['signature', 'fullName']);
    expect(block.every((f) => f.otherParty)).toBe(true);
  });
});

describe('who signs or initials a line', () => {
  it('offers a line whose bracketed hint only says what to write, and signs one that names the applicant', () => {
    const hint = word('(name/initials)', 40, 112, 8);
    const signed = word('(Signed/Applicant)', 300, 112, 8);
    const fields = detect(pageOf([hint, signed], [rule(36, 200, 100), rule(296, 520, 100)]));
    const [initials, signature] = onRow(fields, 100);
    expect(initials).toMatchObject({ kind: 'initials', confidence: 'suggest' });
    expect(signature).toMatchObject({ kind: 'signature', confidence: 'auto' });
    expect(stepTitle(signature, fields)).toBe('Applicant signature');
  });

  /** A signature line with "Date" at its end, captioned under the rule: "____________ ____ / Tenant  Date". */
  const signLine = (who: string, x: number, y: number, x2: number) => ({
    words: [word(who, x + 2, y + 10, 8), word('Date', x2 - 46, y + 10, 8)],
    rule: rule(x, x2, y),
  });
  /** A page of such lines and other words. */
  const signPage = (lines: ReturnType<typeof signLine>[], words: RawTextItem[] = []) =>
    pageOf([...lines.flatMap((l) => l.words), ...words], lines.map((l) => l.rule));
  const stepsOf = ({ fields, blocks }: ReturnType<typeof detectFields>) => guideSteps({ fields, items: [], isOthers: isOthersFor(blocks, EMPTY_PROFILE) });

  it('signs the first of a stack of lines for one role, and leaves the rest and their dates to the other signers', () => {
    // A pet agreement's foot: two landlord lines beside four tenant lines, a row apart.
    const rows = [500, 536, 572, 608];
    const found = detectFields([signPage([...rows.slice(0, 2).map((y) => signLine('Landlord', 29, y, 312)), ...rows.map((y) => signLine('Tenant', 320, y, 594))])]);
    const tenants = rows.map((y) => onRow(found.fields, y).filter((f) => f.rect.x > 316));
    expect(tenants.map((row) => row.map((f) => f.kind))).toEqual(rows.map(() => ['signature', 'date']));
    const [mine, ...theirs] = tenants;
    expect(mine.map((f) => [f.confidence, !!f.otherParty])).toEqual([
      ['auto', false],
      ['auto', false],
    ]);
    for (const f of theirs.flat()) {
      expect(f.otherParty, `${f.kind} at ${f.baseline}`).toBe(true);
      expect(ownerOf(f, found.blocks, EMPTY_PROFILE)).toBe('other');
    }
    // Step by step asks for his own line and its date, and for no one else's.
    expect(stepsOf(found).map((f) => f.id)).toEqual(mine.map((f) => f.id));
  });

  it('picks the landlord’s lines for a signing partner, and offers the co-tenants’ lines unpicked', () => {
    const rows = [500, 536, 572, 608];
    const found = detectFields([signPage([...rows.slice(0, 2).map((y) => signLine('Landlord', 29, y, 312)), ...rows.map((y) => signLine('Tenant', 320, y, 594))])]);
    const { blanks, preset } = sendCandidates({ ...found, widgets: [] }, { items: [], formValues: {} }, EMPTY_PROFILE);
    expect(blanks.map((b) => b.id).sort()).toEqual(found.fields.map((f) => f.id).sort());
    // Sent to the landlord as it stands: his two lines and their dates, not the other tenants' to sign as well.
    expect([...preset].sort()).toEqual(found.fields.filter((f) => f.rect.x < 316).map((f) => f.id).sort());
  });

  it('still numbers the rows of such a stack, so what is left on a co-signer’s row keeps its name', () => {
    // Three authorized signers, each with a title to type: the titles are all steps, and say whose each is.
    const rows = [500, 530, 560];
    const lines = rows.flatMap((y) => [line('Authorized Signature:', 36, y, 330), line('Title:', 350, y, 560)]);
    const found = detectFields([page(lines)]);
    expect(rows.map((y) => onRow(found.fields, y).map((f) => !!f.otherParty))).toEqual([
      [false, false],
      [true, false],
      [true, false],
    ]);
    const steps = stepsOf(found);
    expect(steps.map((f) => stepTitle(f, found.fields))).toEqual([
      'Authorized Signature · Authorized Signature 1',
      'Title · Authorized Signature 1',
      'Title · Authorized Signature 2',
      'Title · Authorized Signature 3',
    ]);
  });

  it('initials the first blank of a row of one role’s initials, and leaves the next to the other signer', () => {
    // A page's foot: "Initialed for Identification by Tenants: ____, ____, and Landlord: ____, ____".
    const ending = (str: string, x2: number) => {
      const w = word(str, 0, 706, 9);
      return { ...w, x: x2 - w.width };
    };
    const words = [ending('Initialed for Identification by Tenants:', 284), word(',', 319, 706, 9), ending(', and Landlord:', 415), word(',', 449, 706, 9)];
    const rules = [rule(288, 316.8, 708), rule(324, 352.8, 708), rule(417.6, 446.4, 708), rule(453.6, 482.4, 708)];
    const found = detectFields([pageOf(words, rules)]);
    const row = onRow(found.fields, 706);
    expect(row.map((f) => f.kind)).toEqual(['initials', 'initials', 'initials', 'initials']);
    expect(row.map((f) => !!f.otherParty)).toEqual([false, true, true, true]);
    expect(stepsOf(found).map((f) => f.id)).toEqual([row[0].id]);
  });

  it('leaves every blank after the first of a longer row to the other signers', () => {
    // "Initialed by Tenants: ____, ____, ____".
    const lead = word('Initialed by Tenants:', 0, 706, 9);
    const words = [{ ...lead, x: 284 - lead.width }, word(',', 319, 706, 9), word(',', 355, 706, 9)];
    const found = detectFields([pageOf(words, [rule(288, 316.8, 708), rule(324, 352.8, 708), rule(360, 388.8, 708)])]);
    const row = onRow(found.fields, 706);
    expect(row.map((f) => [f.kind, !!f.otherParty])).toEqual([
      ['initials', false],
      ['initials', true],
      ['initials', true],
    ]);
    expect(stepsOf(found).map((f) => f.id)).toEqual([row[0].id]);
  });

  it('hands the next blank of such a row to the signer where the first is already initialed', () => {
    const ending = (str: string, x2: number) => {
      const w = word(str, 0, 706, 9);
      return { ...w, x: x2 - w.width };
    };
    const words = [ending('Initialed for Identification by Tenants:', 284), word(',', 319, 706, 9), ending(', and Landlord:', 415), word(',', 449, 706, 9)];
    const rules = [rule(288, 316.8, 708), rule(324, 352.8, 708), rule(417.6, 446.4, 708), rule(453.6, 482.4, 708)];
    // The first tenant's initials, drawn across the first blank.
    const found = detectFields([{ ...pageOf(words, rules), images: [{ x: 290, y: 694, w: 24, h: 16 }] }]);
    const row = onRow(found.fields, 706);
    expect(row.map((f) => [!!f.filled, !!f.otherParty])).toEqual([
      [true, false],
      [false, false],
      [false, true],
      [false, true],
    ]);
    expect(stepsOf(found).map((f) => f.id)).toEqual([row[1].id]);
  });

  it('does the same where the landlord’s initials come first on the row', () => {
    const ending = (str: string, x2: number) => {
      const w = word(str, 0, 706, 9);
      return { ...w, x: x2 - w.width };
    };
    const words = [ending('Initialed for Identification by Landlord:', 284), word(',', 319, 706, 9), ending(', and Tenants:', 415), word(',', 449, 706, 9)];
    const rules = [rule(288, 316.8, 708), rule(324, 352.8, 708), rule(417.6, 446.4, 708), rule(453.6, 482.4, 708)];
    const found = detectFields([pageOf(words, rules)]);
    const row = onRow(found.fields, 706);
    expect(row.map((f) => f.kind)).toEqual(['initials', 'initials', 'initials', 'initials']);
    expect(row.map((f) => !!f.otherParty)).toEqual([true, true, false, true]);
    expect(stepsOf(found).map((f) => f.id)).toEqual([row[2].id]);
  });

  it('keeps a line of the same role in another part of the page as a step: the same person signs each part', () => {
    // Two consents on one page, each signed by the head of household.
    const lines = [300, 580].map((y) => signLine('Signature of Head of Household', 36, y, 400));
    const texts = [word('I authorize the release of my rental history.', 36, 270), word('I authorize a credit check.', 36, 550)];
    const found = detectFields([signPage(lines, texts)]);
    const signatures = found.fields.filter((f) => f.kind === 'signature');
    expect(signatures).toHaveLength(2);
    expect(signatures.some((f) => f.otherParty)).toBe(false);
    expect(stepsOf(found).filter((f) => f.kind === 'signature')).toHaveLength(2);
  });

  it('leaves the second of two lines for one named role on a row, and its date, to the other signer', () => {
    // An asset certification's foot: "Applicant/Tenant Signature  Date" twice on one row.
    const found = detectFields([signPage([signLine('Applicant/Tenant Signature', 36, 500, 290), signLine('Applicant/Tenant Signature', 320, 500, 576)])]);
    const row = onRow(found.fields, 500);
    expect(row.map((f) => [f.kind, !!f.otherParty])).toEqual([
      ['signature', false],
      ['date', false],
      ['signature', true],
      ['date', true],
    ]);
    expect(stepsOf(found).map((f) => f.id)).toEqual(row.slice(0, 2).map((f) => f.id));
  });

  it('takes the first line still open as the signer’s where the one before it is already signed', () => {
    // The same row once the first applicant has signed and sent it on.
    const signed = { ...signPage([signLine('Applicant/Tenant Signature', 36, 500, 290), signLine('Applicant/Tenant Signature', 320, 500, 576)]), images: [{ x: 60, y: 480, w: 120, h: 24 }] };
    const found = detectFields([signed]);
    const [first, , second, date] = onRow(found.fields, 500);
    expect(first).toMatchObject({ kind: 'signature', filled: true });
    expect([second.kind, !!second.otherParty, date.kind, !!date.otherParty]).toEqual(['signature', false, 'date', false]);
    const steps = stepsOf(found).map((f) => f.id);
    expect(steps).toContain(second.id);
    expect(steps).toContain(date.id);
  });

  it('takes the first line still open in a stack as the signer’s where the line above it is already signed', () => {
    // The pet agreement's foot once the first tenant has signed and sent it on: the signer is the next tenant.
    const rows = [500, 536, 572, 608];
    const stack = signPage([...rows.slice(0, 2).map((y) => signLine('Landlord', 29, y, 312)), ...rows.map((y) => signLine('Tenant', 320, y, 594))]);
    const found = detectFields([{ ...stack, images: [{ x: 334, y: 482, w: 150, h: 22 }] }]);
    const [[signed, signedDate], mine, ...theirs] = rows.map((y) => onRow(found.fields, y).filter((f) => f.rect.x > 316));
    expect(signed).toMatchObject({ kind: 'signature', filled: true });
    expect(mine.map((f) => [f.kind, f.confidence, !!f.otherParty, ownerOf(f, found.blocks, EMPTY_PROFILE)])).toEqual([
      ['signature', 'auto', false, 'me'],
      ['date', 'auto', false, 'me'],
    ]);
    for (const f of theirs.flat()) expect(ownerOf(f, found.blocks, EMPTY_PROFILE), `${f.kind} at ${f.baseline}`).toBe('other');
    // The date on the line already signed goes with that signature: it is left to whoever signed it.
    expect(signedDate).toMatchObject({ kind: 'date', otherParty: true });
    expect(stepsOf(found).map((f) => f.id)).toEqual(mine.map((f) => f.id));
    const plan = planAutofill({ fields: found.fields, blocks: found.blocks, profile: EMPTY_PROFILE, today: new Date(2026, 5, 1), filled: new Set(), hasSignature: true, hasInitials: true });
    expect(plan.map((a) => a.field.id)).toEqual(mine.map((f) => f.id));
    // Sent to the landlord, the first tenant's date is offered like the other tenants' lines, not picked for him.
    const { preset } = sendCandidates({ ...found, widgets: [] }, { items: [], formValues: {} }, EMPTY_PROFILE);
    expect([...preset].sort()).toEqual(found.fields.filter((f) => f.rect.x < 316).map((f) => f.id).sort());
  });

  it('leaves the rows under a line already signed in a stack to whoever signed it', () => {
    // Each tenant signs and prints their name under it; the first has done both.
    const rows = [500, 560, 620, 680];
    const lines = rows.flatMap((y) => [signLine('Tenant', 320, y, 594), { words: [word('Printed Name', 322, y + 38, 8)], rule: rule(320, 594, y + 28) }]);
    const found = detectFields([{ ...signPage(lines), images: [{ x: 334, y: 482, w: 150, h: 22 }] }]);
    const [firstName, ownName] = rows.slice(0, 2).map((y) => onRow(found.fields, y + 28)[0]);
    expect([firstName.kind, ownName.kind]).toEqual(['fullName', 'fullName']);
    expect(ownerOf(firstName, found.blocks, EMPTY_PROFILE)).toBe('other');
    expect(ownerOf(ownName, found.blocks, EMPTY_PROFILE)).toBe('me');
    const steps = stepsOf(found).map((f) => f.id);
    expect(steps).toContain(ownName.id);
    expect(steps).not.toContain(firstName.id);
  });

  it('leaves a line signed further down a stack, and the rows under it, to whoever signed it', () => {
    // The second tenant signed and printed their name first; the first line is still open.
    const rows = [500, 560, 620, 680];
    const lines = rows.flatMap((y) => [signLine('Tenant', 320, y, 594), { words: [word('Printed Name', 322, y + 38, 8)], rule: rule(320, 594, y + 28) }]);
    const found = detectFields([{ ...signPage(lines), images: [{ x: 334, y: 542, w: 150, h: 22 }] }]);
    const [own, signed] = rows.slice(0, 2).map((y) => onRow(found.fields, y));
    const [ownName, signedName] = rows.slice(0, 2).map((y) => onRow(found.fields, y + 28)[0]);
    expect(signed[0]).toMatchObject({ kind: 'signature', filled: true });
    expect([...own, ownName].map((f) => [f.kind, ownerOf(f, found.blocks, EMPTY_PROFILE)])).toEqual([
      ['signature', 'me'],
      ['date', 'me'],
      ['fullName', 'me'],
    ]);
    expect([signed[1], signedName].map((f) => ownerOf(f, found.blocks, EMPTY_PROFILE))).toEqual(['other', 'other']);
    const steps = stepsOf(found).map((f) => f.id);
    expect(steps).toEqual(expect.arrayContaining([...own, ownName].map((f) => f.id)));
    expect(steps).not.toEqual(expect.arrayContaining([signed[1].id]));
    expect(steps).not.toEqual(expect.arrayContaining([signedName.id]));
  });

  it('leaves the dates on a stack every tenant has signed as they were: nothing tells whose they are', () => {
    // The landlord countersigning, or a tenant opening the signed copy again to date it.
    const rows = [500, 536, 572, 608];
    const signed = { ...signPage(rows.map((y) => signLine('Tenant', 320, y, 594))), images: rows.map((y) => ({ x: 334, y: y - 18, w: 150, h: 22 })) };
    const found = detectFields([signed]);
    const dates = rows.map((y) => onRow(found.fields, y)[1]);
    expect(rows.map((y) => onRow(found.fields, y)[0].filled)).toEqual([true, true, true, true]);
    expect(dates.map((f) => [f.kind, !!f.otherParty])).toEqual(rows.map(() => ['date', false]));
  });

  it('leaves a line captioned only "Signature" set right under the signer’s own to the next signer', () => {
    // An application's foot: "Date: ____  Signature: ____", and "Signature: ____" again on the row under it.
    const found = detectFields([page([line('Date:', 36, 560, 230), line('Signature:', 270, 560, 566), line('Signature:', 270, 580, 566)])]);
    const signatures = found.fields.filter((f) => f.kind === 'signature').sort((a, b) => a.baseline - b.baseline);
    expect(signatures.map((f) => !!f.otherParty)).toEqual([false, true]);
    expect(stepsOf(found).filter((f) => f.kind === 'signature').map((f) => f.id)).toEqual([signatures[0].id]);
  });

  it('leaves a co-signer’s date to them where "Date" is printed between the line and the date’s own rule', () => {
    // "Signature ____ Date ____" for the applicant, and again on the row under it for the co-applicant.
    const rows = [362, 386];
    const found = detectFields([page(rows.flatMap((y) => [line('Signature', 66, y, 388), line('Date', 396, y, 566)]))]);
    expect(rows.map((y) => onRow(found.fields, y).map((f) => [f.kind, !!f.otherParty]))).toEqual([
      [
        ['signature', false],
        ['date', false],
      ],
      [
        ['signature', true],
        ['date', true],
      ],
    ]);
    expect(stepsOf(found).map((f) => f.id)).toEqual(onRow(found.fields, rows[0]).map((f) => f.id));
  });

  it('asks for both signature lines of two parties set side by side under their own headings', () => {
    // A contract's signature page: "UNIVERSITY:" and "VENDOR:", each over "Signature: / Name: / Title: / Date:".
    const lines = ['Signature:', 'Name:', 'Title:', 'Date:'].flatMap((c, i) => [line(c, 90, 166 + i * 23, 270), line(c, 342, 166 + i * 23, 522)]);
    const found = detectFields([page(lines, [word('UNIVERSITY:', 90, 143), word('VENDOR:', 342, 143)])]);
    const signatures = onRow(found.fields, 166).filter((f) => f.kind === 'signature');
    expect(signatures).toHaveLength(2);
    expect(signatures.map((f) => !!f.otherParty)).toEqual([false, false]);
    expect(stepsOf(found).filter((f) => f.kind === 'signature').map((f) => f.id)).toEqual(signatures.map((f) => f.id));
  });

  it('asks for both lines captioned only "Signature" on one row, and their dates', () => {
    const found = detectFields([signPage([signLine('Signature', 36, 500, 290), signLine('Signature', 320, 500, 576)], [word('SELLER', 36, 470), word('BUYER', 320, 470)])]);
    const row = onRow(found.fields, 500);
    expect(row.map((f) => [f.kind, !!f.otherParty])).toEqual([
      ['signature', false],
      ['date', false],
      ['signature', false],
      ['date', false],
    ]);
    expect(stepsOf(found).map((f) => f.id)).toEqual(row.map((f) => f.id));
  });

  it('asks for both parties’ lines where one party’s block is printed under the other’s', () => {
    const block = (who: string, y: number) => ({ head: word(who, 72, y), lines: [line('By:', 72, y + 14, 300), line('Name:', 72, y + 28, 300), line('Title:', 72, y + 42, 300)] });
    const blocks = [block('COMPANY:', 400), block('CONTRACTOR:', 456)];
    const found = detectFields([page(blocks.flatMap((b) => b.lines), blocks.map((b) => b.head))]);
    const signatures = found.fields.filter((f) => f.kind === 'signature');
    expect(signatures).toHaveLength(2);
    expect(signatures.some((f) => f.otherParty)).toBe(false);
    expect(stepsOf(found).filter((f) => f.kind === 'signature')).toHaveLength(2);
  });

  it('asks for the signature under each of two consents printed close together', () => {
    // One applicant signs both: each line closes its own consent.
    const lines = [300, 360].map((y) => signLine('Signature of Applicant', 36, y, 400));
    const texts = [word('I authorize the release of my rental history.', 36, 280), word('I authorize a credit check.', 36, 340)];
    const found = detectFields([signPage(lines, texts)]);
    const blanks = found.fields.filter((f) => f.kind === 'signature' || f.kind === 'date');
    expect(blanks.map((f) => f.kind).sort()).toEqual(['date', 'date', 'signature', 'signature']);
    expect(blanks.some((f) => f.otherParty)).toBe(false);
    expect(stepsOf(found).map((f) => f.id).sort()).toEqual(blanks.map((f) => f.id).sort());
  });

  it('asks for the initials under each of two statements set side by side', () => {
    // A compliance form: two statements in two columns, each closed by "INITIALS: ____" on the same row.
    const texts = [word('The application and its terms were given to me.', 36, 706, 8), word('I have read the rates in the schedule of fees.', 320, 706, 8)];
    const found = detectFields([page([line('INITIALS:', 150, 730, 290, 8), line('INITIALS:', 430, 730, 566, 8)], texts)]);
    const initials = found.fields.filter((f) => f.kind === 'initials');
    expect(initials).toHaveLength(2);
    expect(initials.some((f) => f.otherParty)).toBe(false);
    expect(stepsOf(found).filter((f) => f.kind === 'initials')).toHaveLength(2);
  });

  it('asks for the initials after each clause of a column', () => {
    const ys = [200, 240, 280, 320];
    const texts = ys.map((y, i) => word(`${i + 1}. No smoking inside the building or on the balcony.`, 36, y - 14));
    const found = detectFields([page(ys.map((y) => line('Initials:', 36, y, 140)), texts)]);
    const initials = found.fields.filter((f) => f.kind === 'initials');
    expect(initials).toHaveLength(4);
    expect(initials.some((f) => f.otherParty)).toBe(false);
    expect(stepsOf(found).filter((f) => f.kind === 'initials')).toHaveLength(4);
  });

  it('asks for the initials on each row of a list of statements', () => {
    // "Initial: ____ I have received the handbook." row under row: one person initials them all.
    const ys = [200, 224, 248];
    const lines = ys.map((y) => line('Initial:', 36, y, 110));
    const texts = ys.map((y, i) => word(['I have received the handbook.', 'I have read the attendance policy.', 'I agree to the dress code.'][i], 118, y));
    const found = detectFields([page(lines, texts)]);
    const initials = found.fields.filter((f) => f.kind === 'initials');
    expect(initials).toHaveLength(3);
    expect(initials.some((f) => f.otherParty)).toBe(false);
    expect(stepsOf(found).filter((f) => f.kind === 'initials')).toHaveLength(3);
  });

  it('asks for both parties’ lines where each row names its party before the line', () => {
    // "LESSOR   By: ____" over "LESSEE   By: ____".
    const found = detectFields([page([line('By:', 160, 400, 400), line('By:', 160, 430, 400)], [word('LESSOR', 72, 400), word('LESSEE', 72, 430)])]);
    const lines = [400, 430].map((y) => onRow(found.fields, y)[0]);
    expect(lines.map((f) => [f.kind, !!f.otherParty])).toEqual([
      ['signature', false],
      ['signature', false],
    ]);
    expect(stepsOf(found).map((f) => f.id)).toEqual(lines.map((f) => f.id));
  });

  it('asks for the signature that closes each clause of a list', () => {
    // "1. I agree to the pet policy.   Signature: ____", and the next clause on the row under it.
    const texts = [word('1. I agree to the pet policy.', 36, 300), word('2. I agree to the parking policy.', 36, 340)];
    const found = detectFields([page([line('Signature:', 380, 300, 560), line('Signature:', 380, 340, 560)], texts)]);
    const lines = [300, 340].map((y) => onRow(found.fields, y)[0]);
    expect(lines.map((f) => [f.kind, !!f.otherParty])).toEqual([
      ['signature', false],
      ['signature', false],
    ]);
    expect(stepsOf(found).map((f) => f.id)).toEqual(lines.map((f) => f.id));
  });

  it('does not let a signature row set aside for the office rename the signer’s own row', () => {
    const found = detectFields([signPage([signLine('Signature', 36, 300, 400), signLine('Signature', 36, 344, 400)], [word('FOR OFFICE USE ONLY', 36, 324)])]);
    expect(titledOn(found.fields, 300)).toEqual(['Signature', 'Date']);
    expect(stepsOf(found).map((f) => f.id)).toEqual(onRow(found.fields, 300).map((f) => f.id));
  });
});

describe('a blank near the page’s edge', () => {
  it('runs a "Date" printed at the end of its rule on past the rule, but stops 18pt short of the edge', () => {
    const sign = word('Signature', 302, 110, 8);
    const date = word('Date', 560, 110, 8);
    const fields = detect(pageOf([sign, date], [rule(300, 590, 100)]));
    const d = fields.find((f) => f.kind === 'date');
    expect(d).toBeDefined();
    expect(d!.rect.x + d!.rect.w).toBeGreaterThan(590);
    expect(d!.rect.x + d!.rect.w).toBeLessThanOrEqual(612 - 18 + 0.01);
  });
});

describe('a table cell', () => {
  it('keeps its whole caption and where it is printed', () => {
    // A row of captioned cells (a page with several reads as a form).
    const captions = ['Start Date', 'Employer', 'Position', 'Monthly Income'].map((c, i) => word(c, 34 + i * 140, 98, 7));
    const v: Rules['v'] = [30, 170, 310, 450, 590].map((x) => ({ x, y1: 90, y2: 120 }));
    const fields = detect({ width: 612, height: 792, items: captions, rules: { h: [rule(30, 590, 90), rule(30, 590, 120)], v, boxes: [] } });
    const cells = fields.filter((f) => f.source === 'cell');
    expect(cells.map((f) => f.caption)).toEqual(['Start Date', 'Employer', 'Position', 'Monthly Income']);
    expect(cells[0]).toMatchObject({ kind: 'date' });
    expect(cells[0].captionRect!.x).toBeCloseTo(34, 0);
    expect(cells[3].captionRect!.x).toBeCloseTo(34 + 3 * 140, 0);
  });
});

describe('step titles that tell repeated blanks apart', () => {
  it('numbers rows printed again and again after what they list', () => {
    const lead = word('List all other persons who will occupy the property:', 36, 80);
    const rows = [100, 120, 140].flatMap((y) => [line('Name:', 36, y, 250), line('Age:', 270, y, 330)]);
    const fields = detect(page(rows, [lead]));
    expect(titledOn(fields, 100)).toEqual(['Name · Person 1', 'Age · Person 1']);
    expect(titledOn(fields, 140)).toEqual(['Name · Person 3', 'Age · Person 3']);
  });

  it('numbers rows under a heading set larger after the heading’s words', () => {
    const head = word('PERSONAL REFERENCES', 36, 80, 12);
    const rows = [100, 120].flatMap((y) => [line('Name:', 36, y, 250), line('Phone:', 270, y, 450)]);
    const fields = detect(page(rows, [head]));
    expect(titledOn(fields, 120)).toEqual(['Name · Personal reference 2', 'Phone · Personal reference 2']);
  });

  it('names blocks that each open with their own words by those words', () => {
    const fields = detect(
      page([
        line('Applicant’s Current Address:', 36, 100, 400),
        line('City:', 48, 120, 250),
        line('State:', 270, 120, 400),
        line('Applicant’s Previous Address:', 36, 150, 400),
        line('City:', 48, 170, 250),
        line('State:', 270, 170, 400),
      ]),
    );
    expect(titledOn(fields, 120)).toEqual(['City · Applicant’s Current Address', 'State · Applicant’s Current Address']);
    expect(titledOn(fields, 170)).toEqual(['City · Applicant’s Previous Address', 'State · Applicant’s Previous Address']);
  });

  it('names a table’s Yes / No boxes by their row and the column heading over them', () => {
    const lead = word('Tenant may keep the following pets:', 36, 72);
    const head = word('Neutered?', 300, 86);
    const rows = [100, 120].map((y) => line('Type:', 36, y, 250));
    const words = [100, 120].flatMap((y) => [word('Yes', 310, y), word('No', 350, y)]);
    const boxes = [100, 120].flatMap((y) => [box(299, y), box(339, y)]);
    const fields = detect(page(rows, [lead, head, ...words], [], boxes));
    expect(titled(fields).filter((t) => t.includes('Neutered'))).toEqual([
      'Pet 1 · Neutered? · Yes',
      'Pet 1 · Neutered? · No',
      'Pet 2 · Neutered? · Yes',
      'Pet 2 · Neutered? · No',
    ]);
  });

  it('names a Yes / No pair by the question printed over it, and each "If yes" line by its question', () => {
    const asks = (q: string, y: number) => [word(q, 36, y), word('Yes', 48, y + 15), word('No', 92, y + 15)];
    const words = [...asks('Have you ever been evicted? If yes, explain below.', 100), ...asks('Have you ever filed for bankruptcy?', 160)];
    const lines = [line('If yes, explain:', 36, 135, 400), line('If yes, explain:', 36, 195, 400)];
    const boxes = [box(36, 115), box(80, 115), box(36, 175), box(80, 175)];
    const fields = detect(page(lines, words, [], boxes));
    const all = titled(fields);
    expect(all).toContain('Have you ever been evicted? · Yes');
    expect(all).toContain('Have you ever filed for bankruptcy? · No');
    expect(titledOn(fields, 135)).toEqual(['If yes, explain · Have you ever been evicted?']);
    expect(titledOn(fields, 195)).toEqual(['If yes, explain · Have you ever filed for bankruptcy?']);
  });

  it('says what a blank captioned only "to" goes on from', () => {
    const fields = detect(page([line('Employed from:', 36, 100, 200), line('to:', 210, 100, 320)]));
    expect(titled(fields)).toEqual(['Employed from', 'To · Employed from']);
  });

  it('says the part of the document twins sit in, never the document’s own title', () => {
    const fields = detect(
      page(
        [line('Property:', 36, 100, 400), line('Phone:', 36, 160, 300), line('Phone:', 36, 240, 300)],
        [word('RESIDENTIAL LEASE APPLICATION', 150, 60, 14), word('A. APPLICANT INFORMATION', 36, 130), word('B. RELEASE OF INFORMATION', 36, 210)],
      ),
    );
    expect(titled(fields)).toEqual(['Property', 'Phone · Applicant information', 'Phone · Release of information']);
  });
});

describe('words a title is made of', () => {
  const field = (over: Partial<Field>): Field => ({
    id: 'f', page: 0, rect: { x: 0, y: 0, w: 100, h: 12 }, baseline: 10, fontSize: 9, kind: 'unknown', label: '', confidence: 'none', source: 'line', ...over,
  });

  it('spells out a short form and reads a signing word with whose hand it is', () => {
    const attn = field({ caption: 'Attn:', label: 'Attn' });
    const signed = field({ caption: 'Signed/Applicant', kind: 'signature', label: 'Signature' });
    expect(stepTitle(attn, [attn])).toBe('Attention');
    expect(stepTitle(signed, [signed])).toBe('Applicant signature');
  });

  it('reads a box captioned Y or N as the question’s Yes or No', () => {
    const y = field({ kind: 'check', caption: 'Y', label: 'Y', section: 'Smoker?' });
    expect(stepTitle(y, [y])).toBe('Smoker? · Yes');
  });

  it('calms capitals word by word, an apostrophe inside its word, and each part of a section on its own', () => {
    expect(calmCaps('DRIVER’S LICENSE')).toBe('Driver’s license');
    expect(calmCaps("DRIVER'S LICENSE NO.")).toBe("Driver's license no.");
    expect(calmSection('Pet 1 · Neutered? · PET AUTHORIZATION AND PET DESCRIPTION')).toBe('Pet 1 · Neutered? · Pet authorization and pet description');
  });

  it('names what a table lists from its lead-in', () => {
    expect(nounOf('List names and birth dates of all occupants')).toBe('Occupant');
    expect(nounOf('List all vehicles to be parked on the property')).toBe('Vehicle');
    expect(nounOf('Tenant may keep the following pets')).toBe('Pet');
  });
});
