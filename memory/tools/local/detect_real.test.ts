// Local-only: prints what detection finds in the real reference documents.
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { detectFields } from '../../src/engine/detect';

const dir = process.env.DOCS!;
test('dump', async () => {
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.pdf'))) {
    const bytes = new Uint8Array(readFileSync(`${dir}/${f}`));
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    const det = detectFields(ex.texts);
    console.log(`\n===== ${f.slice(9, 50)} pages=${ex.pages.length} widgets=${ex.widgets.length} sealed=${ex.hasDigitalSignature} fields=${det.fields.length}`);
    console.log('blocks', JSON.stringify(det.blocks));
    for (const x of det.fields) {
      console.log(`p${x.page + 1} ${x.kind.padEnd(12)} ${x.confidence.padEnd(7)} ${x.source.padEnd(10)} x=${x.rect.x.toFixed(0)} y=${x.baseline.toFixed(0)} w=${x.rect.w.toFixed(0)} blk=${x.blockId ?? '-'} rep=${x.repeatKey ? 'y' : '-'}`);
    }
  }
}, 60000);
