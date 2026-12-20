/**
 * Reading a file's scanned pages (src/pdf/ocr.ts readScans): pages are drawn one at a time while
 * their reading runs side by side, a page that draws blank is drawn again, and pages that came out
 * with the same picture are drawn again at the end and read again when they now differ. WebKit has
 * been seen to draw a page blank, or with another page's picture, when two pages drew at once.
 * Drawing, the cache and the reading itself are stand-ins here; each picture is a few gray pixels.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanPage } from '../src/pdf/scan';

const sim = vi.hoisted(() => ({
  /** Pictures each page draws, attempt after attempt (the last one repeats). */
  script: new Map<number, number[]>(),
  attempts: new Map<number, number>(),
  drawing: 0,
  mostDrawing: 0,
  reading: 0,
  mostReading: 0,
  read: [] as number[],
}));

const BLANK = 255;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

vi.mock('tesseract.js', () => ({ createWorker: vi.fn(), OEM: { LSTM_ONLY: 1 } }));
vi.mock('../src/state/scanCache', () => ({
  scanKey: async (bytes: Uint8Array) => Array.from(bytes).join('.'),
  loadFile: async () => new Map(),
  loadPage: async () => undefined,
  storePage: async () => undefined,
}));
vi.mock('../src/pdf/scan', () => ({
  wordsOf: () => [],
  release: () => undefined,
  renderPage: async (page: { n: number }) => {
    sim.drawing++;
    sim.mostDrawing = Math.max(sim.mostDrawing, sim.drawing);
    const attempt = sim.attempts.get(page.n) ?? 0;
    sim.attempts.set(page.n, attempt + 1);
    const pictures = sim.script.get(page.n)!;
    const picture = pictures[Math.min(attempt, pictures.length - 1)];
    await wait(3);
    sim.drawing--;
    return { canvas: { canvas: { width: 4, height: 1 } }, gray: { width: 4, height: 1, data: new Uint8Array(4).fill(picture) }, scale: 1, pageWidth: 1, pageHeight: 1 };
  },
  // The reading records which picture it was given, as its skew.
  analysePage: async (rendered: { gray: { data: Uint8Array } }): Promise<ScanPage> => {
    sim.reading++;
    sim.mostReading = Math.max(sim.mostReading, sim.reading);
    await wait(20);
    sim.reading--;
    sim.read.push(rendered.gray.data[0]);
    return { items: [], rules: { h: [], v: [], boxes: [] }, skew: rendered.gray.data[0] };
  },
}));

let readScans: typeof import('../src/pdf/ocr').readScans;
beforeAll(async () => {
  vi.stubGlobal('document', { baseURI: 'http://localhost/' });
  vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
  ({ readScans } = await import('../src/pdf/ocr'));
});
beforeEach(() => {
  sim.script.clear();
  sim.attempts.clear();
  sim.read.length = 0;
  sim.mostDrawing = sim.mostReading = 0;
});

/** Reads pages 1..n of a document whose pages draw as scripted; returns the picture each page was read from. */
async function readAll(script: number[][]) {
  script.forEach((pictures, i) => sim.script.set(i + 1, pictures));
  const proxy = { getPage: async (n: number) => ({ n, cleanup: () => undefined }) };
  const out = await readScans(proxy as never, script.map((_, i) => i), new Uint8Array([1, 2, 3]));
  return script.map((_, i) => out.get(i)?.skew);
}

describe('reading the scanned pages of a file', () => {
  it('draws one page at a time while pages are read side by side', async () => {
    expect(await readAll([[10], [20], [30], [40]])).toEqual([10, 20, 30, 40]);
    expect(sim.mostDrawing).toBe(1);
    expect(sim.mostReading).toBe(2);
  });

  it('draws a page that came out blank once more before reading it', async () => {
    expect(await readAll([[10], [BLANK, 20], [30]])).toEqual([10, 20, 30]);
    expect(sim.attempts.get(2)).toBe(2);
    expect(sim.read).not.toContain(BLANK);
    // A page that is blank on paper stays blank: drawn twice, then read as it is.
    expect(await readAll([[BLANK], [20]])).toEqual([BLANK, 20]);
  });

  it('reads again a page that first drew with another page’s picture', async () => {
    // Page 1 first draws page 2's picture; drawn again at the end, it shows its own and is read again.
    expect(await readAll([[20, 10], [20], [30]])).toEqual([10, 20, 30]);
    expect(sim.attempts.get(1)).toBe(2);
    expect(sim.attempts.get(2)).toBe(2);
    expect(sim.attempts.get(3)).toBe(1);
  });

  it('keeps pages that really are alike as read', async () => {
    expect(await readAll([[50], [50]])).toEqual([50, 50]);
    expect(sim.read).toEqual([50, 50]);
    expect(sim.attempts.get(1)).toBe(2);
  });
});
