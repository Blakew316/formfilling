// Local-only: every blank the guide asks for on one document, with its label and the printed words around it.
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { detectFields } from '../../src/engine/detect';
import { buildSegments } from '../../src/engine/textModel';
import { isOthersFor } from '../../src/engine/autofill';
import { EMPTY_PROFILE } from '../../src/engine/profile';
import { guideSteps, stepLabel } from '../../src/ui/guideSteps';

test('dump', async () => {
  const file = process.env.PDF!;
  const bytes = new Uint8Array(readFileSync(file));
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, doc as never, bytes);
  const det = detectFields(ex.texts);
  const segs = ex.texts.map((t) => buildSegments(t.items, t.charWidth));
  const others = isOthersFor(det.blocks, EMPTY_PROFILE);
  const steps = guideSteps({ fields: det.fields, items: [], isOthers: others });
  console.log(`fields=${det.fields.length} steps=${steps.length} others=${det.fields.filter(others).length}`);
  const asked = new Set(steps.map((f) => f.id));
  for (const f of det.fields.filter((x) => !asked.has(x.id))) console.log(`NOT ASKED p${f.page + 1} ${f.kind} "${f.label}" other=${others(f)} filled=${!!f.filled} x=${f.rect.x.toFixed(0)} y=${f.baseline.toFixed(0)}`);
  steps.forEach((f, i) => {
    const line = segs[f.page].filter((s) => Math.abs(s.baseline - f.baseline) < 4);
    const left = line.filter((s) => s.left < f.rect.x).map((s) => s.text.replace(/_{2,}/g, '▁')).join(' | ');
    console.log(`${String(i + 1).padStart(3)} p${f.page + 1} ${f.kind.padEnd(10)} ${f.source.padEnd(9)} x=${f.rect.x.toFixed(0)}..${(f.rect.x + f.rect.w).toFixed(0)} y=${f.baseline.toFixed(0)} title="${stepLabel(f)}"  ⟵ ${left.slice(-90)}`);
  });
}, 60000);
