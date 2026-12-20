// Local-only: prints what detection finds in the rental application.
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { detectFields } from '../../src/engine/detect';

test('rental', async () => {
  const bytes = new Uint8Array(readFileSync(process.env.DOC!));
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, doc as never, bytes);
  ex.texts.forEach((t, i) => console.log(`page ${i + 1}: h=${t.rules?.h.length} v=${t.rules?.v.length} boxes=${t.rules?.boxes.length}`));
  const det = detectFields(ex.texts);
  for (const f of det.fields) console.log(`p${f.page + 1} ${f.source.padEnd(10)} ${f.kind.padEnd(13)} ${f.confidence.padEnd(7)} x=${f.rect.x.toFixed(0).padStart(3)} y=${f.rect.y.toFixed(0).padStart(3)} w=${f.rect.w.toFixed(0).padStart(3)} h=${f.rect.h.toFixed(0).padStart(2)} b=${f.baseline.toFixed(1)} fs=${f.fontSize.toFixed(1)} ac=${f.slots ? f.slots.map((s) => s.x.toFixed(1)+"+"+s.w.toFixed(1)).join(",") + (f.marks ?? "") : ""} "${f.label}"`);
  console.log('total', det.fields.length);
}, 60000);
