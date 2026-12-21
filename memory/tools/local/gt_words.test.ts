// Local-only: per page, every word (as detection's text model sees it) with its x extent and baseline, plus drawn
// lines, small squares, cells, underscore runs and images, in detection coordinates (PDF points, top-left origin, y down).
// For writing ground-truth blank lists. PDFS = paths joined by ":" ; OUT = directory. Output named after the parent dir
// when the file is called form.pdf.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { buildSegments } from '../../src/engine/textModel';
import { mergeH } from '../../src/engine/grid';

const r1 = (n: number) => Math.round(n * 10) / 10;
const rr = (r: { x: number; y: number; w: number; h: number }) => ({ x: r1(r.x), y: r1(r.y), w: r1(r.w), h: r1(r.h) });

test('gtwords', async () => {
  const out = process.env.OUT!;
  mkdirSync(out, { recursive: true });
  for (const file of process.env.PDFS!.split(':').filter(Boolean)) {
    const name = /^form\.pdf$/i.test(basename(file)) ? basename(dirname(file)) : basename(file).replace(/\.pdf$/i, '');
    const bytes = new Uint8Array(readFileSync(file));
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    const pages = ex.texts.map((t, i) => {
      const segs = buildSegments(t.items, t.charWidth);
      const words: { t: string; x1: number; x2: number; b: number; sz: number; seg: number; line: number }[] = [];
      const unders: { x1: number; x2: number; y: number }[] = [];
      segs.forEach((s, si) => {
        const re = /_{2,}|(?:(?!_{2,})\S)+/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(s.text))) {
          const a = s.x0[m.index], b = s.x1[m.index + m[0].length - 1];
          words.push({ t: m[0], x1: r1(a), x2: r1(b), b: r1(s.baseline), sz: r1(s.fontSize), seg: si, line: s.line });
        }
        const ru = /_{3,}/g;
        while ((m = ru.exec(s.text))) {
          const a = s.x0[m.index], b = s.x1[m.index + m[0].length - 1];
          if (a !== undefined && b !== undefined) unders.push({ x1: r1(a), x2: r1(b), y: r1(s.baseline) });
        }
      });
      return {
        page: i + 1, width: r1(t.width), height: r1(t.height),
        segments: segs.map((s) => ({ text: s.text, left: r1(s.left), right: r1(s.right), baseline: r1(s.baseline), size: r1(s.fontSize), line: s.line })),
        words, unders,
        hLines: mergeH(t.rules?.h ?? []).map((l) => ({ x1: r1(l.x1), x2: r1(l.x2), y: r1(l.y) })),
        rawH: (t.rules?.h ?? []).map((l) => ({ x1: r1(l.x1), x2: r1(l.x2), y: r1(l.y) })),
        vLines: (t.rules?.v ?? []).map((l) => ({ x: r1(l.x), y1: r1(l.y1), y2: r1(l.y2) })),
        boxes: (t.rules?.boxes ?? []).map(rr),
        cells: (t.rules?.cells ?? []).map(rr),
        images: (t.images ?? []).map(rr),
      };
    });
    writeFileSync(`${out}/${name}.json`, JSON.stringify({ file: name, numPages: doc.numPages, scanPages: ex.scanPages, pages }, null, 1));
    console.log(`${name}: pages=${pages.length} words=${pages.reduce((n, p) => n + p.words.length, 0)} boxes=${pages.reduce((n, p) => n + p.boxes.length, 0)} cells=${pages.reduce((n, p) => n + p.cells.length, 0)}`);
  }
}, 600000);
