import { describe, expect, it } from 'vitest';
import { stepFont } from '../src/ui/ItemBar';

// The bar shows the size to one decimal; A+ and A− must change what it shows.
const shown = (size: number) => Math.round(size * 10) / 10;

describe('stepFont', () => {
  it('moves a fitted size that shows as a whole number to the next one', () => {
    // A blank's fitted size such as 11.977 shows as 12; A+ used to land on 12 and look dead.
    expect(shown(stepFont(11.977275, 1))).toBe(13);
    expect(shown(stepFont(11.977275, -1))).toBe(11);
    expect(shown(stepFont(12.02, 1))).toBe(13);
    expect(shown(stepFont(12.02, -1))).toBe(11);
  });
  it('rounds a fractional size to the next whole number', () => {
    expect(stepFont(12.4, 1)).toBe(13);
    expect(stepFont(12.4, -1)).toBe(12);
    expect(stepFont(12, 1)).toBe(13);
    expect(stepFont(12, -1)).toBe(11);
  });
  it('stays within 6 and 48', () => {
    expect(stepFont(6, -1)).toBe(6);
    expect(stepFont(48, 1)).toBe(48);
    expect(stepFont(6.3, -1)).toBe(6);
    // 6.04 shows as 6: a step down would change nothing on screen, so the bar disables A− there.
    expect(stepFont(6.04, -1)).toBe(shown(6.04));
  });
});
