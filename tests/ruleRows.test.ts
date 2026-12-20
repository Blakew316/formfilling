/**
 * Line blanks named by the rows around them, on synthetic page text: boxes captioned at their top and
 * closed by a rule, a caption ending in "▶" or ":" over the room beside a rule, words under a rule that
 * open the next numbered item, rules with no room over them or walls hanging from them, a second line
 * that wraps to the margin, a bracketed party before a caption, and underscore lines stacked under a
 * lead-in or touching on one row. Step by step titles each blank from these.
 */
import { describe, expect, it } from 'vitest';
import { detectFields, type PageText } from '../src/engine/detect';
import type { Field, Rules } from '../src/engine/types';
import { stepTitle } from '../src/ui/guideSteps';
import { endOf, pageOf, rule, word } from './fixtures/pageText';

const detect = (page: PageText) => detectFields([page]).fields;
const titles = (fields: Field[]) => fields.map((f) => stepTitle(f, fields));
/** A page with vertical rules too (pageOf draws none). */
const withWalls = (page: PageText, v: Rules['v']): PageText => ({ ...page, rules: { ...page.rules!, v } });
const bottom = (f: Field) => f.rect.y + f.rect.h;

describe('a rule that closes boxes captioned at their top', () => {
  it('is the boxes’ writing line, each named by its caption without the item number', () => {
    const items = [word('3a Your first name', 38, 108, 7), word('3b Social security number', 302, 108, 7), word('4 Home address', 38, 132, 7)];
    const page = withWalls(pageOf(items, [rule(36, 576, 100), rule(36, 576, 124)]), [{ x: 300, y1: 100, y2: 124 }]);
    const fields = detect(page).filter((f) => f.source === 'line');
    expect(fields.map((f) => [f.caption, f.kind])).toEqual([
      ['Your first name', 'firstName'],
      ['Social security number', 'ssn'],
    ]);
    // Under its caption, down to the rule, and inside the walls.
    for (const f of fields) {
      expect(f.rect.y).toBeGreaterThan(108);
      expect(bottom(f)).toBeCloseTo(123.5, 0);
    }
    expect(fields[0].rect.x + fields[0].rect.w).toBeLessThan(300);
    expect(fields[1].rect.x).toBeGreaterThan(300);
  });
});

describe('a caption over the room beside a rule', () => {
  it('names the room from the caption down to the rule when it points at it ("▶")', () => {
    const cap = word('Daytime telephone number ▶', 36, 100, 8);
    const [field, ...rest] = detect(pageOf([cap], [rule(endOf(cap) + 4, 300, 112)]));
    expect(rest).toHaveLength(0);
    expect(field).toMatchObject({ caption: 'Daytime telephone number', kind: 'phone' });
    expect(field.rect.y).toBeCloseTo(92, 0);
    expect(bottom(field)).toBeCloseTo(111.5, 0);
  });
});

describe('words under a rule that name nothing on it', () => {
  it('leaves a rule alone when the words under it open the next numbered item', () => {
    const next = word('(8) Due to the condition, the patient was', 36, 110, 9);
    expect(detect(pageOf([next], [rule(36, 576, 100)]))).toHaveLength(0);
  });

  it('makes no blank over a rule a few points under another (a box’s bottom, then the next box’s top)', () => {
    const head = word('VEHICLE IDENTIFICATION NUMBER', 36, 214, 7);
    expect(detect(pageOf([head], [rule(36, 576, 200), rule(18, 594, 205)]))).toHaveLength(0);
  });

  it('makes no blank over a rule with walls hanging from it: the words under it head a table', () => {
    const heads = [word('Household Member Name(s)', 36, 232.5), word('Relationship', 220, 232.5), word('Sex', 323, 232.5)];
    const page = withWalls(pageOf(heads, [rule(30, 580, 220)]), [
      { x: 184.5, y1: 220.1, y2: 236.7 },
      { x: 310.5, y1: 220.1, y2: 236.7 },
    ]);
    expect(detect(page)).toHaveLength(0);
  });

  it('leaves a rule alone when the labels under it head the cells between it and the next', () => {
    const items = [word('LAST NAME:', 40, 460, 10), word('FIRST NAME:', 219, 460, 10)];
    const fields = detect(pageOf(items, [rule(36, 576, 451.3), rule(36, 576, 476.5)]));
    expect(fields.map((f) => [f.source, f.caption])).toEqual([
      ['label', 'LAST NAME'],
      ['label', 'FIRST NAME'],
    ]);
  });

  it('keeps a line under "Started new business (specify) ▶ ____" as its second line, not the next row’s caption', () => {
    const ask = word('Started new business (specify type) ▶', 70, 404, 8);
    const next = word('Hired employees (Check the box and see line 13.)', 70, 428, 8);
    const fields = detect(pageOf([ask, next], [rule(endOf(ask) + 2, 266.7, 406), rule(57.4, 266.7, 420)]));
    expect(fields.map((f) => f.section)).toEqual(['line 1', 'line 2']);
    expect(fields.every((f) => f.caption === fields[0].caption)).toBe(true);
    expect(fields[1].caption).not.toMatch(/Hired/);
  });

  it('takes no second line from a border drawn a few points under the line', () => {
    // A worksheet's last row: its amount line, then the worksheet's border just under it.
    const row = [word('15 Add lines 2, 4, 5, and 14. Enter the result here', 40.4, 657.4, 9), word('. . . . . . . .', 300, 657.4, 9), word('15 $', 493.5, 657.4, 9)];
    const fields = detect(pageOf(row, [rule(503.8, 576.3, 660), rule(36, 576, 666)]));
    expect(fields.map((f) => [f.caption, f.section ?? null])).toEqual([['15', null]]);
  });
});

describe('the heading on a rule', () => {
  it('names the rest of the rule when dot leaders point at it', () => {
    const ask = word('8b Enter the number of LLC members . . . . . .', 40, 100, 8);
    const fields = detect(pageOf([ask], [rule(36, 576, 101)]));
    expect(fields).toHaveLength(1);
    expect(fields[0].caption).toMatch(/LLC members$/);
    expect(fields[0].rect.x).toBeGreaterThan(endOf(ask) - 1);
  });

  it('names nothing after a heading that only trails off ("IF the applicant...")', () => {
    const head = word('IF the applicant...', 36, 127.7, 8);
    expect(detect(pageOf([head], [rule(35.8, 150, 132)]))).toHaveLength(0);
  });
});

describe('a second line of an answer', () => {
  it('wraps to the margin when the first line ends its row', () => {
    const ask = word('Physical Modifications: Any Needed?', 36, 180.2);
    const what = word('If so, what?', 248.4, 180.2);
    const who = word('Who will do?', 256.3, 192.2);
    const fields = detect(pageOf([ask, what, who], [rule(198, 243, 182.7), rule(301.5, 581.3, 182.7), rule(30.6, 250.9, 194.7), rule(319.5, 581.3, 194.7)]));
    const wrapped = fields.find((f) => Math.abs(f.rect.x - 30.6) < 1);
    expect(wrapped).toMatchObject({ section: 'line 2' });
    expect(titles(fields)).toContain('What? · line 2');
  });

  it('does not take a short rule left of a line that does not end its row', () => {
    const date = word('Date:', 200, 100);
    const title = word('Title:', 340, 100);
    const fields = detect(pageOf([date, title], [rule(230, 330, 101), rule(370, 576, 101), rule(36, 85, 113)]));
    expect(fields.map((f) => f.caption)).toEqual(['Date', 'Title']);
  });
});

describe('a bracket before the caption', () => {
  it('says whose the blank is: "(Spouse’s Employment) Started ____"', () => {
    const mine = word('(Applicant Employment) Started', 36, 719.6);
    const theirs = word('(Spouse’s Employment) Started', 36, 743.6);
    const fields = detect(pageOf([mine, theirs], [rule(endOf(mine) + 4, 373.5, 722.2), rule(endOf(mine) + 4, 373.5, 746.2)]));
    expect(fields.map((f) => [f.caption, f.section])).toEqual([
      ['Started', 'Applicant Employment'],
      ['Started', 'Spouse’s Employment'],
    ]);
  });
});

describe('date parts under one caption', () => {
  it('stops a short part before the next rule on its row instead of running over it', () => {
    const under = word('Month / Day / Year', 125, 577.8, 8);
    const fields = detect(pageOf([under], [rule(125.9, 145.1, 571.1), rule(153.2, 172.4, 571.1), rule(180.5, 209.7, 571.1)]));
    expect(fields).toHaveLength(3);
    for (let i = 1; i < fields.length; i++) expect(fields[i - 1].rect.x + fields[i - 1].rect.w).toBeLessThan(fields[i].rect.x);
  });
});

describe('underscore lines', () => {
  it('stacked under a lead-in are the lines of its answer', () => {
    const lead = word('Description of items to be purchased:', 43, 315.2, 9);
    const run = '_'.repeat(60);
    const lines = [338, 350.3, 362.7].map((y) => word(run, 43, y, 10.3));
    const fields = detect(pageOf([lead, ...lines]));
    expect(fields.map((f) => f.section)).toEqual(['line 1', 'line 2', 'line 3']);
    expect(titles(fields)).toEqual(['line 1', 'line 2', 'line 3'].map((l) => `Description of items to be purchased · ${l}`));
    expect(fields.every((f) => f.confidence === 'none')).toBe(true);
  });

  it('that touch on one row are one blank', () => {
    const first = word('This agreement made and entered into this _____', 90, 141.7);
    const gap = endOf(first);
    const second = word('________ day of', gap + 38.6, 141.7);
    const fields = detect(pageOf([first, second], [rule(gap, gap + 38.6, 144.2)]));
    const blanks = fields.filter((f) => f.rect.y < 150 && f.rect.y > 125);
    expect(blanks).toHaveLength(1);
    // From the first run's underscores to the end of the second's.
    expect(Math.abs(blanks[0].rect.x - (endOf(first) - endOf(word('_____', 0, 0))))).toBeLessThan(2);
    expect(Math.abs(blanks[0].rect.x + blanks[0].rect.w - (second.x + endOf(word('________', 0, 0))))).toBeLessThan(2);
    expect(blanks[0].kind).toBe('date');
  });
});
