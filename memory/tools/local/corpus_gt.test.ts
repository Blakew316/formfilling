// Local-only corpus tooling: for each PDF, the app extractor's widgets (plus signature widgets, which
// extractDocument leaves out), page sizes, and the page as detection sees it (text segments, underscore
// runs, drawn lines, small squares and cells). Coordinates: PDF points, origin top-left, y down.
// PDFS = paths joined by ":" ; OUT = directory for <name>.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { buildSegments } from '../../src/engine/textModel';
import { mergeH } from '../../src/engine/grid';
import { applyMatrix } from '../../src/engine/geometry';
import type { Matrix } from '../../src/engine/types';

const r1 = (n: number) => Math.round(n * 10) / 10;
const rr = (r: { x: number; y: number; w: number; h: number }) => ({ x: r1(r.x), y: r1(r.y), w: r1(r.w), h: r1(r.h) });

test('corpus', async () => {
  const out = process.env.OUT!;
  mkdirSync(out, { recursive: true });
  for (const file of process.env.PDFS!.split(':').filter(Boolean)) {
    const name = /^form\.pdf$/i.test(basename(file)) ? basename(dirname(file)) : basename(file).replace(/\.pdf$/i, '');
    try {
      const bytes = new Uint8Array(readFileSync(file));
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
      const ex = await extractDocument(pdfjs as never, doc as never, bytes);
      // Raw widget annotations: flags and signature fields, which extractDocument does not return.
      const raw: unknown[] = [];
      for (let i = 0; i < doc.numPages; i++) {
        const page = await doc.getPage(i + 1);
        const view = page.getViewport({ scale: 1 }).transform as Matrix;
        const annots = (await page.getAnnotations()) as Record<string, any>[];
        for (const a of annots) {
          if (a.subtype !== 'Widget') continue;
          const [x1, y1] = applyMatrix(view, a.rect[0], a.rect[1]);
          const [x2, y2] = applyMatrix(view, a.rect[2], a.rect[3]);
          raw.push({
            page: i, name: a.fieldName ?? null, fieldType: a.fieldType ?? null, flags: a.annotationFlags ?? 0,
            fieldFlags: a.fieldFlags ?? 0, hidden: !!a.hidden, readOnly: !!a.readOnly, pushButton: !!a.pushButton,
            checkBox: !!a.checkBox, radioButton: !!a.radioButton, hasAppearance: !!a.hasAppearance,
            alt: a.alternativeText ?? '', exportValue: a.exportValue ?? a.buttonValue ?? null,
            rect: rr({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }),
            maxLen: a.maxLen ?? null, comb: !!a.comb, multiLine: !!a.multiLine,
          });
        }
        page.cleanup();
      }
      const pages = ex.texts.map((t, i) => {
        const segs = buildSegments(t.items, t.charWidth);
        const unders: { x1: number; x2: number; y: number }[] = [];
        for (const s of segs) {
          const re = /_{3,}/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(s.text))) {
            const a = s.x0[m.index], b = s.x1[m.index + m[0].length - 1];
            if (a !== undefined && b !== undefined) unders.push({ x1: r1(a), x2: r1(b), y: r1(s.baseline) });
          }
        }
        return {
          page: i + 1, width: r1(t.width), height: r1(t.height),
          segments: segs.map((s) => ({ text: s.text, left: r1(s.left), right: r1(s.right), baseline: r1(s.baseline), size: r1(s.fontSize) })),
          unders,
          hLines: mergeH(t.rules?.h ?? []).map((l) => ({ x1: r1(l.x1), x2: r1(l.x2), y: r1(l.y) })),
          vLines: (t.rules?.v ?? []).map((l) => ({ x: r1(l.x), y1: r1(l.y1), y2: r1(l.y2) })),
          boxes: (t.rules?.boxes ?? []).map(rr),
          cells: (t.rules?.cells ?? []).map(rr),
          images: (t.images ?? []).map(rr),
        };
      });
      const widgets = ex.widgets.map((w) => ({
        id: w.id, page: w.page, rect: rr(w.rect), type: w.type, name: w.name, label: w.label, readOnly: !!w.readOnly,
        comb: !!w.comb, maxLength: w.maxLength ?? null, multiline: !!w.multiline, exportValue: w.exportValue ?? null,
        options: w.options ?? null, value: w.value, borderColor: w.borderColor ?? null, borderWidth: w.borderWidth ?? null,
        background: w.background ?? null, fontSize: w.fontSize ?? null,
      }));
      writeFileSync(`${out}/${name}.json`, JSON.stringify({ file: name, numPages: doc.numPages, scanPages: ex.scanPages, pages, widgets, raw }, null, 1));
      console.log(`${name}: pages=${pages.length} widgets=${widgets.length} raw=${raw.length}`);
      await (doc as unknown as { cleanup?: () => Promise<void> }).cleanup?.();
    } catch (e) {
      console.log(`${name}: ERROR ${(e as Error).message}`);
      writeFileSync(`${out}/${name}.json`, JSON.stringify({ file: name, error: String((e as Error).message) }));
    }
  }
}, 600000);
