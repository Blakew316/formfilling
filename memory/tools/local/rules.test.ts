import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
test('rules', async () => {
  const bytes = new Uint8Array(readFileSync(process.env.DOC!));
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, doc as never, bytes);
  const r = ex.texts[0].rules!;
  console.log('V near row 140-160:', JSON.stringify(r.v.filter(v => v.y2 > 138 && v.y1 < 160).map(v => [Math.round(v.x*10)/10, Math.round(v.y1), Math.round(v.y2)])));
  console.log('V near row 195-215:', JSON.stringify(r.v.filter(v => v.y2 > 193 && v.y1 < 215).map(v => [Math.round(v.x*10)/10, Math.round(v.y1), Math.round(v.y2)])));
  const r2 = ex.texts[1].rules!;
  console.log('p2 boxes', JSON.stringify(r2.boxes.map(b => [b.x, b.y, b.w, b.h].map(n => Math.round(n*10)/10))));
}, 60000);
