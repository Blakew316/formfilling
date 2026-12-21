// Local-only corpus tooling: image-only "scan" copies of flattened forms. ROOT = corpus directory, SLUGS = slugs joined
// by ",". Reads ROOT/work/scanpng/<slug>/p-<n>.png (pages rendered at 200 dpi, gray, by pdftoppm) and the page sizes the
// extractor saw (ROOT/work/flat/<slug>.json), writes ROOT/scan/<slug>.pdf: one page per image, each image filling a
// page of the original size, nothing else on the page.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';

test('scan copies', async () => {
  const root = process.env.ROOT!;
  mkdirSync(`${root}/scan`, { recursive: true });
  for (const slug of process.env.SLUGS!.split(',').filter(Boolean)) {
    const dump = JSON.parse(readFileSync(`${root}/work/flat/${slug}.json`, 'utf8')) as { pages: { page: number; width: number; height: number }[] };
    const dir = `${root}/work/scanpng/${slug}`;
    const pngs = readdirSync(dir).filter((f) => /^p-\d+\.png$/.test(f)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    if (pngs.length !== dump.pages.length) throw new Error(`${slug}: ${pngs.length} images for ${dump.pages.length} pages`);
    const doc = await PDFDocument.create();
    doc.setTitle(`${slug} (scanned copy)`);
    doc.setProducer('corpus scan copy');
    doc.setCreator('corpus scan copy');
    for (let i = 0; i < pngs.length; i++) {
      const { width, height } = dump.pages[i];
      const img = await doc.embedPng(new Uint8Array(readFileSync(`${dir}/${pngs[i]}`)));
      const page = doc.addPage([width, height]);
      page.drawImage(img, { x: 0, y: 0, width, height });
    }
    const out = await doc.save();
    writeFileSync(`${root}/scan/${slug}.pdf`, out);
    console.log(slug, 'pages', pngs.length, 'bytes', out.length);
  }
}, 600000);
