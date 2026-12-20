import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { detectFields } from '../../src/engine/detect';
const dir = '/root/.claude/uploads/af7b822a-7d87-5705-8c5a-33c489b3e762';
test('noise', async () => {
  for (const f of readdirSync(dir).filter((n) => /Matrix|G-1|Reseller_Agreement/.test(n))) {
    const bytes = new Uint8Array(readFileSync(`${dir}/${f}`));
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    const det = detectFields(ex.texts);
    for (const x of det.fields.filter((x) => x.source !== 'underscore' && x.source !== 'label'))
      console.log(f.slice(9, 30), `p${x.page + 1} ${x.source} ${x.kind} w=${x.rect.w.toFixed(0)} h=${x.rect.h.toFixed(1)} fs=${x.fontSize.toFixed(1)} before=${JSON.stringify(x.label)}`);
  }
}, 120000);
