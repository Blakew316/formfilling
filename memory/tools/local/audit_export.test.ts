// Local-only (audit): fills a fillable PDF's own fields through the app's export path and writes the result.
// PDF = input ; OUT = output file ; VALUES = JSON object { fieldName: value } (names as FormWidget.name).
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { exportPdf } from '../../src/engine/exportPdf';

test('export', async () => {
  const bytes = new Uint8Array(readFileSync(process.env.PDF!));
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, doc as never, bytes);
  const values = JSON.parse(process.env.VALUES ?? '{}') as Record<string, string>;
  // Resolve short names ("f1_01[0]") to the full field name.
  const formValues: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    const w = ex.widgets.find((x) => x.name === k || x.name.endsWith('.' + k));
    if (!w) throw new Error('no widget ' + k);
    formValues[w.name] = v;
  }
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (...a: unknown[]) => warnings.push(a.map(String).join(' '));
  const out = await exportPdf({ bytes, pages: ex.pages, items: [], formValues, baselineRatio: 0.8, widgets: ex.widgets });
  console.warn = warn;
  writeFileSync(process.env.OUT!, out);
  console.log(JSON.stringify({ wrote: process.env.OUT, bytes: out.length, values: Object.keys(formValues).length, warnings }));
}, 120000);
