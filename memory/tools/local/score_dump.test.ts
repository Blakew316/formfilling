// Local-only, for score analysis (patterns.py): per page, the words with per-character x, merged h-rules, v-rules,
// small squares and comb cells, in detection's coordinates (PDF points, origin top-left). PDFS=a.pdf:b.pdf OUT=dir
// Skipped unless PDFS is set.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { buildSegments } from '../../src/engine/textModel';
import { mergeH } from '../../src/engine/grid';

const r1 = (n: number) => Math.round(n * 10) / 10;
test.skipIf(!process.env.PDFS)('dump', async () => {
  const out = process.env.OUT!;
  mkdirSync(out, { recursive: true });
  for (const file of process.env.PDFS!.split(':').filter(Boolean)) {
    const bytes = new Uint8Array(readFileSync(file));
    const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: pdfjs.VerbosityLevel.ERRORS });
    const doc = await task.promise;
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    const pages = ex.texts.map((t, i) => ({
      page: i + 1, width: r1(t.width), height: r1(t.height),
      segments: buildSegments(t.items, t.charWidth).map((s) => ({ text: s.text, left: r1(s.left), right: r1(s.right), baseline: r1(s.baseline), size: r1(s.fontSize), x0: s.x0.map(r1), x1: s.x1.map(r1) })),
      h: mergeH(t.rules?.h ?? []).map((l) => [r1(l.x1), r1(l.x2), r1(l.y)]),
      v: (t.rules?.v ?? []).map((l) => [r1(l.x), r1(l.y1), r1(l.y2)]),
      boxes: (t.rules?.boxes ?? []).map((b) => [r1(b.x), r1(b.y), r1(b.w), r1(b.h)]),
      cells: (t.rules?.cells ?? []).map((b) => [r1(b.x), r1(b.y), r1(b.w), r1(b.h)]),
    }));
    writeFileSync(`${out}/${basename(file).replace(/\.pdf$/i, '')}.json`, JSON.stringify({ pages }));
    await task.destroy();
  }
}, 600000);
