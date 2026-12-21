// Local-only: detection on the reference documents compared field by field with the saved baseline.
// Prints every field whose page, rect, kind, label, confidence or source changed, appeared or went away,
// and (CAP=1) the caption, section and title each field now gets. ONLY = doc name filter.
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { detectFields } from '../../src/engine/detect';
import { guideSteps, stepTitle } from '../../src/ui/guideSteps';
import { isOthersFor } from '../../src/engine/autofill';
import { EMPTY_PROFILE } from '../../src/engine/profile';

const SP = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad';
const DOCS = ['A1', 'Addendum', 'G-1', 'Rental-signed', 'Rental', 'Reseller'];
const r1 = (n: number) => Math.round(n * 10) / 10;

interface Row { page: number; kind: string; label: string; confidence: string; source: string; x: number; y: number; w: number; h: number; baseline: number; other?: boolean; step?: number | null; blockId?: string | null; title?: string; caption?: string | null; section?: string | null }
const key = (f: Row) => `p${f.page} ${f.source} ${f.kind}/${f.confidence} "${f.label}" ${f.x},${f.y} ${f.w}x${f.h} b${f.baseline}`;

test('refcheck', async () => {
  for (const name of DOCS.filter((d) => !process.env.ONLY || d === process.env.ONLY)) {
    const base = (JSON.parse(readFileSync(`${SP}/baseline/${name}.json`, 'utf8')) as { fields: Row[] }).fields;
    const bytes = new Uint8Array(readFileSync(`${SP}/testdocs/${name}.pdf`));
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    const det = detectFields(ex.texts);
    const others = isOthersFor(det.blocks, EMPTY_PROFILE);
    const steps = guideSteps({ fields: det.fields, items: [], isOthers: others });
    const order = new Map(steps.map((f, i) => [f.id, i + 1]));
    const now = det.fields.map((f) => ({
      other: others(f), step: order.get(f.id) ?? null, blockId: f.blockId ?? null,
      page: f.page + 1, kind: f.kind, label: f.label, confidence: f.confidence, source: f.source,
      x: r1(f.rect.x), y: r1(f.rect.y), w: r1(f.rect.w), h: r1(f.rect.h), baseline: r1(f.baseline),
      caption: f.caption, section: f.section, title: stepTitle(f, det.fields),
    }));
    const before = new Set(base.map(key));
    const after = new Set(now.map(key));
    const gone = base.filter((f) => !after.has(key(f)));
    const added = now.filter((f) => !before.has(key(f)));
    console.log(`${name}: before=${base.length} now=${now.length} changed: -${gone.length} +${added.length}`);
    for (const f of gone) console.log(`  - ${key(f)}`);
    for (const f of added) console.log(`  + ${key(f)}`);
    // Who a blank belongs to, its signature block and whether the guide asks for it.
    const at = (f: Row) => `p${f.page} ${f.source} ${f.x},${f.y} ${f.w}x${f.h}`;
    const was = new Map(base.map((f) => [at(f), f]));
    for (const f of now) {
      const b = was.get(at(f));
      if (b && (b.other !== f.other || !!b.blockId !== !!f.blockId || (b.step === null) !== (f.step === null))) console.log(`  ~ ${at(f)} other ${b.other}->${f.other} block ${b.blockId}->${f.blockId} step ${b.step}->${f.step}`);
      // TITLES=1: every step title, caption or section that differs from the baseline's.
      if (process.env.TITLES && b && (b.title !== f.title || (b.caption ?? '') !== (f.caption ?? '') || (b.section ?? '') !== (f.section ?? '')))
        console.log(`  t ${at(f)} ${f.kind} title "${b.title}" -> "${f.title}" | cap "${b.caption ?? ''}" -> "${f.caption ?? ''}" | sec "${b.section ?? ''}" -> "${f.section ?? ''}"`);
    }
    if (process.env.CAP) for (const f of now) console.log(`    ${key(f)} | cap="${f.caption ?? ''}" sec="${f.section ?? ''}" title="${f.title}"`);
  }
}, 180000);
