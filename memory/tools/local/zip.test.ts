import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
test('zip', async () => {
  const bytes = new Uint8Array(readFileSync(process.env.DOC!));
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, doc as never, bytes);
  const r = ex.texts[0].rules!;
  console.log('H near y 195-215, x>420:', JSON.stringify(r.h.filter(h => h.y > 190 && h.y < 216 && h.x2 > 420).map(h => [Math.round(h.x1), Math.round(h.x2), Math.round(h.y*10)/10])));
  console.log('V near zip:', JSON.stringify(r.v.filter(v => v.x > 430 && v.y2 > 190 && v.y1 < 216).map(v => [Math.round(v.x*10)/10, Math.round(v.y1), Math.round(v.y2)])));
  const r2 = ex.texts[1].rules!;
  console.log('p2 H near signature:', JSON.stringify(r2.h.filter(h => h.y > 580 && h.y < 610).map(h => [Math.round(h.x1), Math.round(h.x2), Math.round(h.y*10)/10])));
}, 60000);
