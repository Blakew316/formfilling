// usage: node merge.mjs out.pdf a.pdf[:pages] b.pdf[:pages] ...   pages like 1-4 (1-based, inclusive)
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/home/user/formfilling/package.json');
const { PDFDocument } = require('@cantoo/pdf-lib');
const [out, ...parts] = process.argv.slice(2);
const doc = await PDFDocument.create();
for (const part of parts) {
  const m = /^(.*?)(?::(\d+)-(\d+))?$/.exec(part);
  const bytes = new Uint8Array(readFileSync(m[1]));
  let src;
  try { src = await PDFDocument.load(bytes, { updateMetadata: false }); }
  catch (e) { if (!/encrypt/i.test(String(e.message))) throw e; src = await PDFDocument.load(bytes, { updateMetadata: false, password: '' }); }
  const from = m[2] ? Number(m[2]) - 1 : 0;
  const to = m[3] ? Number(m[3]) - 1 : src.getPageCount() - 1;
  const idx = []; for (let i = from; i <= to; i++) idx.push(i);
  for (const p of await doc.copyPages(src, idx)) doc.addPage(p);
}
writeFileSync(out, await doc.save());
console.log(out, 'pages', doc.getPageCount());
