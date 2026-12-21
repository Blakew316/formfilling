// Local-only: per-PDF summary for corpus intake: pages, page sizes, widgets, scan pages, text volume, drawn lines,
// and how many blanks detection finds. PDFS = paths joined by ":" ; OUT = directory (named by parent dir).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { buildSegments } from '../../src/engine/textModel';
import { mergeH } from '../../src/engine/grid';
import { detectFields } from '../../src/engine/detect';

test('check', async () => {
  const out = process.env.OUT!;
  mkdirSync(out, { recursive: true });
  for (const file of process.env.PDFS!.split(':').filter(Boolean)) {
    const name = basename(dirname(file));
    try {
      const bytes = new Uint8Array(readFileSync(file));
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
      let rawWidgets = 0;
      let annots = 0;
      for (let i = 1; i <= doc.numPages; i++) {
        const p = await doc.getPage(i);
        const a = (await p.getAnnotations()) as { subtype: string }[];
        annots += a.length;
        rawWidgets += a.filter((x) => x.subtype === 'Widget').length;
      }
      const ex = await extractDocument(pdfjs as never, doc as never, bytes);
      const det = detectFields(ex.texts);
      const pages = ex.texts.map((t, i) => {
        const segs = buildSegments(t.items, t.charWidth);
        return {
          page: i + 1, w: Math.round(t.width), h: Math.round(t.height),
          chars: t.items.reduce((n, it) => n + it.str.replace(/\s+/g, '').length, 0),
          segments: segs.length, hLines: mergeH(t.rules?.h ?? []).length, vLines: (t.rules?.v ?? []).length,
          images: (t.images ?? []).length, fields: det.fields.filter((f) => f.page === i).length,
        };
      });
      const kinds: Record<string, number> = {};
      for (const f of det.fields) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
      const res = { name, pages: ex.texts.length, widgets: ex.widgets.length, rawWidgets, annots, scanPages: ex.scanPages, sig: ex.hasDigitalSignature, fields: det.fields.length, kinds, perPage: pages };
      writeFileSync(`${out}/${name}.check.json`, JSON.stringify(res, null, 1));
      console.log(`CHECK ${name} pages=${res.pages} widgets=${res.widgets} raw=${rawWidgets} annots=${annots} scan=[${ex.scanPages.join(',')}] fields=${res.fields} kinds=${JSON.stringify(kinds)} chars=${pages.map((p) => p.chars).join(',')} hl=${pages.map((p) => p.hLines).join(',')} vl=${pages.map((p) => p.vLines).join(',')} size=${pages.map((p) => `${p.w}x${p.h}`).join(',')}`);
    } catch (e) {
      console.log(`CHECK ${name} ERROR ${(e as Error).message}`);
    }
  }
}, 600000);
