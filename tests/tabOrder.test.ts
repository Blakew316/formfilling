import { describe, expect, it } from 'vitest';
import { readingOrder, spotsFrom, type Spot } from '../src/ui/tabOrder';

const spot = (id: string, page: number, x: number, y: number, w = 80, h = 12): Spot => ({ id, page, rect: { x, y, w, h } });

describe('tab order through blanks', () => {
  it('reads a page line by line, left to right', () => {
    // Detection order: grid cell found last, but it sits on the first line.
    const spots = [spot('name', 0, 60, 100), spot('date', 0, 300, 140), spot('title', 0, 60, 140), spot('cell', 0, 300, 101)];
    expect([...spots].sort(readingOrder).map((s) => s.id)).toEqual(['name', 'cell', 'title', 'date']);
  });

  it('keeps blanks on one line together when their underlines sit a little apart', () => {
    expect(readingOrder(spot('left', 0, 60, 100.8), spot('right', 0, 300, 100))).toBeLessThan(0);
  });

  it('puts every blank on an earlier page first', () => {
    expect(readingOrder(spot('a', 0, 300, 700), spot('b', 1, 10, 10))).toBeLessThan(0);
  });

  it('goes to the next blank after the one being typed, across pages', () => {
    const spots = [spot('a', 0, 60, 100), spot('b', 0, 300, 100), spot('c', 0, 60, 200), spot('d', 2, 60, 50)];
    expect(spotsFrom(spots, spots[1], false).map((s) => s.id)).toEqual(['c', 'd']);
    expect(spotsFrom(spots, spots[2], true).map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('starts from loose text that is not on a blank', () => {
    const spots = [spot('a', 0, 60, 100), spot('b', 0, 60, 300)];
    expect(spotsFrom(spots, spot('note', 0, 200, 180, 40, 14), false).map((s) => s.id)).toEqual(['b']);
    expect(spotsFrom(spots, spot('note', 0, 200, 180, 40, 14), true).map((s) => s.id)).toEqual(['a']);
  });

  it('stops at the last blank instead of going round', () => {
    const spots = [spot('a', 0, 60, 100), spot('b', 0, 60, 300)];
    expect(spotsFrom(spots, spots[1], false)).toEqual([]);
    expect(spotsFrom(spots, spots[0], true)).toEqual([]);
  });
});
