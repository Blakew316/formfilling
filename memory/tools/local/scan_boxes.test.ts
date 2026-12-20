// Local-only: check boxes found on the real scans in $SCANS (comma-separated dirs). Every rental
// application must give its four Yes/No boxes on page 2; the reseller and addendum scans have none.
import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { estimateSkew, faintThreshold, findRules, flatten, inkOf, toGray, type Raster } from '../../src/engine/raster';
import { extractDocument } from '../../src/pdf/extract';

const RENTAL_P2 = [
  [139, 96],
  [160, 96],
  [139, 117],
  [160, 117],
];

test.skipIf(!process.env.SCANS)('check boxes on real scans', async () => {
  const files = process.env.SCANS!.split(',').flatMap((d) => readdirSync(d).filter((n) => n.endsWith('.pdf')).map((n) => `${d}/${n}`));
  for (const file of files) {
    const name = file.split('/').pop()!;
    const rental = /rental/i.test(name);
    const bytes = new Uint8Array(readFileSync(file));
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    for (const i of ex.scanPages ?? []) {
      const page = await doc.getPage(i + 1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(300 / 72, Math.sqrt(12_000_000 / (base.width * base.height)));
      const vp = page.getViewport({ scale });
      const W = Math.round(vp.width);
      const H = Math.round(vp.height);
      const cc = (doc as any).canvasFactory.create(W, H);
      cc.context.fillStyle = '#ffffff';
      cc.context.fillRect(0, 0, W, H);
      await page.render({ canvasContext: cc.context, canvas: cc.canvas, viewport: vp }).promise;
      let gray = toGray(cc.context.getImageData(0, 0, W, H).data, W, H);
      let { image: flat, threshold } = flatten(gray);
      const skew = estimateSkew(inkOf(flat, threshold));
      if (Math.abs(skew) >= (0.05 * Math.PI) / 180) {
        const c2 = (doc as any).canvasFactory.create(W, H);
        c2.context.fillStyle = '#ffffff';
        c2.context.fillRect(0, 0, W, H);
        c2.context.translate(W / 2, H / 2);
        c2.context.rotate(-skew);
        c2.context.drawImage(cc.canvas, -W / 2, -H / 2);
        gray = toGray(c2.context.getImageData(0, 0, W, H).data, W, H);
        ({ image: flat, threshold } = flatten(gray));
      }
      const ink: Raster = inkOf(flat, threshold);
      const boxes = findRules(ink, scale, inkOf(flat, faintThreshold(threshold))).boxes.map((b) => [b.x / scale, b.y / scale]);
      console.log(`${name} p${i + 1} boxes=${boxes.length} ${boxes.map(([x, y]) => `${x.toFixed(0)},${y.toFixed(0)}`).join(' ')}`);
      if (!rental) expect(boxes, `${name} p${i + 1}`).toEqual([]);
      else if (i === 1)
        for (const [x, y] of RENTAL_P2) expect(boxes.some(([bx, by]) => Math.abs(bx - x) < 2 && Math.abs(by - y) < 2), `${name} box at ${x},${y}`).toBe(true);
    }
  }
}, 1_800_000);
