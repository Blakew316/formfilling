// Local-only: writes what detection finds in each PDF as JSON, to diff detection changes and check them against a list of the real blanks.
// PDFS = paths separated by ":" ; OUT = directory for <name>.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { detectFields } from '../../src/engine/detect';
import { isOthersFor } from '../../src/engine/autofill';
import { EMPTY_PROFILE } from '../../src/engine/profile';
import { guideSteps, stepTitle } from '../../src/ui/guideSteps';

const r1 = (n: number) => Math.round(n * 10) / 10;
test('json', async () => {
  const out = process.env.OUT!;
  mkdirSync(out, { recursive: true });
  for (const file of process.env.PDFS!.split(':').filter(Boolean)) {
    const bytes = new Uint8Array(readFileSync(file));
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    const det = detectFields(ex.texts);
    const others = isOthersFor(det.blocks, EMPTY_PROFILE);
    const steps = guideSteps({ fields: det.fields, items: [], isOthers: others });
    const order = new Map(steps.map((f, i) => [f.id, i + 1]));
    const fields = det.fields.map((f) => ({
      id: f.id, page: f.page + 1, kind: f.kind, label: f.label, caption: f.caption ?? null, section: f.section ?? null,
      title: stepTitle(f, det.fields), confidence: f.confidence, source: f.source,
      x: r1(f.rect.x), y: r1(f.rect.y), w: r1(f.rect.w), h: r1(f.rect.h), baseline: r1(f.baseline),
      captionRect: f.captionRect ? { x: r1(f.captionRect.x), y: r1(f.captionRect.y), w: r1(f.captionRect.w), h: r1(f.captionRect.h) } : null,
      filled: !!f.filled, other: others(f), step: order.get(f.id) ?? null, blockId: f.blockId ?? null,
    }));
    const name = basename(file).replace(/\.pdf$/i, '');
    writeFileSync(`${out}/${name}.json`, JSON.stringify({ file: name, pages: ex.texts.map((t) => ({ width: t.width, height: t.height })), count: det.fields.length, steps: steps.length, fields }, null, 1));
    console.log(`${name}: fields=${det.fields.length} steps=${steps.length}`);
  }
}, 120000);
