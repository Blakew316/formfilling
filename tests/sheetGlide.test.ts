/**
 * The arithmetic of Step by step's sheet glide (src/ui/sheetGlide.ts) on made-up layouts shaped like the sheet's:
 * the top row, the progress bar, the question, the box, the too-long note, Back/Skip/Next and the finish. The one
 * rule under everything: a glide starts each part, and the sheet's edge, where it was drawn, so nothing jumps.
 */
import { describe, expect, it } from 'vitest';
import { cornerKeyframes, drawnAt, glideBox, isStill, layoutChange, lookKeyframes, planGlide, type Drawn, type GlidePlan, type PartBox, type SheetLayout } from '../src/ui/sheetGlide';

const GAP = 10;
const PAD = 12;

/** A sheet laid out top to bottom from its parts' heights, with the sheet's gaps and bottom padding. */
function sheet(parts: [string, number][], opts: { h?: number; scroll?: number; w?: number; card?: boolean; pad?: number } = {}): SheetLayout<string> {
  const map = new Map<string, PartBox>();
  let y = 0;
  for (const [k, size] of parts) {
    map.set(k, { top: y, size });
    y += size + GAP;
  }
  const content = y - GAP + (opts.pad ?? PAD);
  return { h: opts.h ?? content, w: opts.w ?? 390, card: opts.card ?? false, scroll: opts.scroll ?? 0, parts: map };
}

const STEP: [string, number][] = [['top', 54], ['bar', 3], ['step1', 58], ['input', 56], ['nav', 54]];
const none = () => false;

/** Where a part is drawn, from the sheet's bottom edge, with a glide's offset on it. */
const drawnPos = (l: SheetLayout<string>, k: string, shift = 0) => l.parts.get(k)!.top - l.scroll - l.h + shift;

describe('layoutChange', () => {
  const was = sheet(STEP);

  it('takes the first layout, a new width and the other layout of the sheet as they are', () => {
    expect(layoutChange(null, was)).toBe('take');
    expect(layoutChange(was, { ...was, w: 664 })).toBe('take');
    expect(layoutChange(was, { ...was, card: true })).toBe('take');
  });

  it('glides when the height changes or a part moves, appears or goes', () => {
    expect(layoutChange(was, sheet(STEP, { h: was.h + 28.5 }))).toBe('glide');
    expect(layoutChange(was, sheet([...STEP.slice(0, 4), ['note', 18.5], ['nav', 54]], { h: was.h }))).toBe('glide');
    expect(layoutChange(was, sheet(STEP.slice(0, 4), { h: was.h }))).toBe('glide');
    const moved = sheet(STEP);
    moved.parts.set('nav', { top: moved.parts.get('nav')!.top + 0.5, size: 54 });
    expect(layoutChange(was, moved)).toBe('glide');
  });

  it('leaves a glide alone when nothing moved, down to a fraction of a pixel', () => {
    expect(layoutChange(was, sheet(STEP))).toBe('same');
    const nudged = sheet(STEP, { h: was.h + 0.3 });
    nudged.parts.set('input', { top: nudged.parts.get('input')!.top + 0.2, size: 56.1 });
    expect(layoutChange(was, nudged)).toBe('same');
  });
});

describe('planGlide', () => {
  it('glides to a question of three lines: the edge and what is above ride up, the box and the buttons stay', () => {
    const was = sheet(STEP);
    const now = sheet([['top', 54], ['bar', 3], ['step2', 75.9], ['input', 56], ['nav', 54]]);
    const g = planGlide(was, now, null, (k) => k === 'step2');
    expect(g.edge).toEqual([was.h, now.h]);
    expect(g.shifts.get('top')).toBeCloseTo(17.9);
    expect(g.shifts.get('bar')).toBeCloseTo(17.9);
    // The new question rides with the edge and brings its own way in (its slide), so it is not faded.
    expect(g.shifts.get('step2')).toBeCloseTo(17.9);
    expect(g.fades.has('step2')).toBe(false);
    expect(g.shifts.has('input')).toBe(false);
    expect(g.shifts.has('nav')).toBe(false);
  });

  it('opens room for the too-long note: the box rides up with the edge, the note with it, fading in', () => {
    const was = sheet(STEP);
    const now = sheet([...STEP.slice(0, 4), ['note', 18.5], ['nav', 54]]);
    expect(now.h - was.h).toBeCloseTo(28.5);
    const g = planGlide(was, now, null, none);
    expect(g.edge).toEqual([was.h, now.h]);
    for (const k of ['top', 'bar', 'step1', 'input', 'note']) expect(g.shifts.get(k)).toBeCloseTo(28.5);
    expect(g.fades.get('note')).toBe(0);
    expect(g.shifts.has('nav')).toBe(false);
  });

  it('at its full height, slides Back/Skip/Next down for the note and fades the note in where it stays', () => {
    const was = sheet(STEP, { h: 240 });
    const now = sheet([...STEP.slice(0, 4), ['note', 18.5], ['nav', 54]], { h: 240 });
    const g = planGlide(was, now, null, none);
    expect(g.edge).toBeNull();
    expect(g.shifts.get('nav')).toBeCloseTo(-28.5);
    expect(g.shifts.has('note')).toBe(false);
    expect(g.fades.get('note')).toBe(0);
    for (const k of ['top', 'bar', 'step1', 'input']) expect(g.shifts.has(k)).toBe(false);
  });

  it('counts the content scrolled before and after', () => {
    const was = sheet([...STEP.slice(0, 4), ['note', 18.5], ['nav', 54]], { h: 240, scroll: 40 });
    // The note goes: the content is shorter, and the browser scrolls back as far as it can.
    const now = sheet(STEP, { h: 240, scroll: 23 });
    const g = planGlide(was, now, null, none);
    for (const k of ['top', 'bar', 'step1', 'input', 'nav']) expect(drawnPos(was, k)).toBeCloseTo(drawnPos(now, k, g.shifts.get(k) ?? 0));
  });

  it('keeps a part whose height changes on its bottom edge (the keyboard lets the question take only its lines)', () => {
    const was = sheet(STEP);
    const now = sheet([['top', 54], ['bar', 3], ['step1', 28.6], ['input', 56], ['nav', 54]], { pad: 10 });
    const g = planGlide(was, now, null, none);
    expect(g.edge).toEqual([was.h, now.h]);
    // The padding under Back/Skip/Next went from 12 to 10: everything at the bottom moves 2px down, from where it was.
    expect(g.shifts.get('step1')).toBeCloseTo(-2);
    expect(g.shifts.get('nav')).toBeCloseTo(-2);
    expect(g.shifts.get('top')).toBeCloseTo(now.h - was.h);
  });

  it('back from the finish: Back/Skip/Next, the box and the question appear where they will stay', () => {
    const was = sheet([['top', 54], ['bar', 3], ['end', 420]]);
    const now = sheet(STEP);
    const g = planGlide(was, now, null, (k) => k === 'step1');
    expect(g.edge).toEqual([was.h, now.h]);
    expect(g.shifts.get('top')).toBeCloseTo(now.h - was.h);
    for (const k of ['step1', 'input', 'nav']) expect(g.shifts.has(k)).toBe(false);
    expect(g.fades.get('nav')).toBe(0);
    expect(g.fades.get('input')).toBe(0);
    expect(g.fades.has('step1')).toBe(false);
  });

  it('on to the finish: the finish rides up with the edge, as it would not fit under the edge where it starts', () => {
    const was = sheet(STEP);
    const now = sheet([['top', 54], ['bar', 3], ['end', 420]]);
    const g = planGlide(was, now, null, none);
    expect(g.shifts.get('end')).toBeCloseTo(now.h - was.h);
    expect(g.fades.get('end')).toBe(0);
  });

  it('rides a new part that has an old one under it, even on a shrinking sheet', () => {
    const was = sheet([['top', 54], ['bar', 3], ['end', 420], ['nav', 54]]);
    const now = sheet([['top', 54], ['bar', 3], ['step1', 58], ['nav', 54]]);
    const g = planGlide(was, now, null, none);
    expect(g.shifts.get('step1')).toBeCloseTo(now.h - was.h);
  });

  it('brings in a part that was empty (a title with no words yet) as a new one', () => {
    const was = sheet([['top', 54], ['bar', 3], ['cap', 0], ['step1', 58], ['nav', 54]]);
    const now = sheet([['top', 54], ['bar', 3], ['cap', 20], ['step1', 58], ['nav', 54]]);
    const g = planGlide(was, now, null, none);
    expect(g.fades.get('cap')).toBe(0);
    expect(g.shifts.get('cap')).toBeCloseTo(now.h - was.h);
  });

  it('retargets a glide under way from what it has drawn, part by part', () => {
    const short = sheet(STEP);
    const tall = sheet([...STEP.slice(0, 4), ['note', 18.5], ['nav', 54]]);
    const first = planGlide(short, tall, null, none);
    for (const p of [0, 0.3, 0.72, 1]) {
      const drawn = drawnAt(first, tall.h, p, () => p);
      // The note goes again before the first glide is over.
      const back = planGlide(tall, short, drawn, none);
      expect(back.edge?.[0] ?? short.h).toBeCloseTo(short.h + (tall.h - short.h) * p);
      for (const k of ['top', 'bar', 'step1', 'input', 'nav']) {
        expect(drawnPos(short, k, back.shifts.get(k) ?? 0)).toBeCloseTo(drawnPos(tall, k, drawn.shifts.get(k) ?? 0));
      }
    }
  });

  it('carries on a fade that was under way', () => {
    const was = sheet(STEP);
    const now = sheet([...STEP.slice(0, 4), ['note', 18.5], ['nav', 54]]);
    const drawn: Drawn<string> = { edge: was.h + 10, shifts: new Map([['note', 18.5]]), fades: new Map([['note', 0.4]]) };
    const later = sheet([...STEP.slice(0, 4), ['note', 18.5], ['nav', 54]], { h: now.h });
    const g = planGlide(now, later, drawn, none);
    expect(g.fades.get('note')).toBe(0.4);
    expect(g.edge).toEqual([was.h + 10, now.h]);
    expect(g.shifts.get('note')).toBeCloseTo(18.5);
  });

  it('plans nothing when two changes cancel out before a frame was drawn', () => {
    const was = sheet(STEP);
    expect(isStill(planGlide(was, sheet(STEP), null, none))).toBe(true);
  });
});

describe('drawnAt', () => {
  const plan: GlidePlan<string> = { edge: [275, 303.5], shifts: new Map([['input', 28.5]]), fades: new Map([['note', 0]]) };

  it('draws the start, the middle and the end of a glide', () => {
    expect(drawnAt(plan, 303.5, 0, () => 0)).toEqual({ edge: 275, shifts: new Map([['input', 28.5]]), fades: new Map([['note', 0]]) });
    const mid = drawnAt(plan, 303.5, 0.5, () => 0.5);
    expect(mid.edge).toBeCloseTo(289.25);
    expect(mid.shifts.get('input')).toBeCloseTo(14.25);
    expect(mid.fades.get('note')).toBeCloseTo(0.5);
    const end = drawnAt(plan, 303.5, 1, () => 1);
    expect(end.edge).toBe(303.5);
    expect(end.fades.size).toBe(0);
  });

  it('keeps the edge at rest when the glide leaves it alone', () => {
    expect(drawnAt({ edge: null, shifts: new Map(), fades: new Map() }, 240, 0.4, () => 1).edge).toBe(240);
  });
});

describe('the look', () => {
  it('slides on the phone and scales from the bottom edge on the card', () => {
    expect(lookKeyframes([275, 303.5], false)).toEqual([{ translate: '0 28.5px' }, { translate: '0 0' }]);
    expect(lookKeyframes([503.5, 275], false)).toEqual([{ translate: '0 -228.5px' }, { translate: '0 0' }]);
    expect(lookKeyframes([285, 570], true)).toEqual([{ scale: '1 0.5' }, { scale: '1 1' }]);
  });

  it('keeps the card corners round while its look scales', () => {
    const frames = cornerKeyframes([285, 570], 30);
    expect(frames[0]).toEqual({ offset: 0, borderRadius: '30px / 60px' });
    expect(frames.at(-1)).toEqual({ offset: 1, borderRadius: '30px / 30px' });
    // Drawn at the scale of the moment, every keyframe's corner is 30 high.
    for (const f of frames) {
      const scale = (285 + 285 * (f.offset as number)) / 570;
      expect(parseFloat((f.borderRadius as string).split('/')[1]) * scale).toBeCloseTo(30);
    }
  });
});

describe('glideBox', () => {
  const rest = { fits: true, card: false, scroll: 0, scrollbar: 0 };

  it('clips a taller sheet at its bottom and shows what rides above a shorter one', () => {
    expect(glideBox([275, 303.5], rest)).toBe('clip');
    expect(glideBox([303.5, 275], rest)).toBe('show');
    expect(glideBox([303.5, 275], { ...rest, card: true })).toBe('show');
  });

  it('leaves a taller sheet that still scrolls as laid out, scrollbar and all', () => {
    expect(glideBox([232, 292.9], { ...rest, fits: false })).toBe('scroll');
    expect(glideBox([232, 292.9], { ...rest, fits: false, card: true, scrollbar: 15 })).toBe('scroll');
  });

  it('covers what rides below a shorter phone sheet that still scrolls (the keyboard up on a small phone)', () => {
    expect(glideBox([292.9, 232], { ...rest, fits: false })).toBe('cover');
  });

  it('takes as it is a scrolled sheet, a shorter card that still scrolls, and a scrollbar that would go', () => {
    expect(glideBox([275, 303.5], { ...rest, scroll: 40 })).toBeNull();
    expect(glideBox([292.9, 232], { ...rest, fits: false, card: true })).toBeNull();
    expect(glideBox([292.9, 232], { ...rest, fits: false, scrollbar: 15 })).toBeNull();
    // Rounding of the box's two widths is not a scrollbar.
    expect(glideBox([292.9, 232], { ...rest, fits: false, scrollbar: 1 })).toBe('cover');
  });
});
