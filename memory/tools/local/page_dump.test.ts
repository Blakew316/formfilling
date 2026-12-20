// Local-only: the printed words (as detection's text model sees them) and drawn lines of every page, as JSON,
// in the coordinates detection uses (PDF points, origin top-left, y grows down). PDFS = paths joined by ":" ; OUT = directory.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { buildSegments } from '../../src/engine/textModel';
import { mergeH } from '../../src/engine/grid';

const r1 = (n: number) => Math.round(n * 10) / 10;
test('pages', async () => {
  const out = process.env.OUT!;
  mkdirSync(out, { recursive: true });
  for (const file of process.env.PDFS!.split(':').filter(Boolean)) {
    const bytes = new Uint8Array(readFileSync(file));
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    const pages = ex.texts.map((t, i) => ({
      page: i + 1, width: r1(t.width), height: r1(t.height),
      segments: buildSegments(t.items, t.charWidth).map((s) => ({ text: s.text, left: r1(s.left), right: r1(s.right), baseline: r1(s.baseline), size: r1(s.fontSize), line: s.line })),
      hLines: mergeH(t.rules?.h ?? []).map((l) => ({ x1: r1(l.x1), x2: r1(l.x2), y: r1(l.y) })),
      vLines: (t.rules?.v ?? []).map((l) => ({ x: r1(l.x), y1: r1(l.y1), y2: r1(l.y2) })),
    }));
    const name = basename(file).replace(/\.pdf$/i, '');
    writeFileSync(`${out}/${name}.json`, JSON.stringify({ file: name, pages }, null, 1));
    console.log(`${name}: pages=${pages.length} segments=${pages.reduce((n, p) => n + p.segments.length, 0)} hLines=${pages.reduce((n, p) => n + p.hLines.length, 0)}`);
  }
}, 120000);
