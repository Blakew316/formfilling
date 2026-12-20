// Opens scanned PDFs in a build of the app (Chromium, as installed) and records every blank the workspace shows, read
// from the DOM: each .page (data-page, CSS size) and its .slot buttons (id "slot-<field id>", CSS box = rect * zoom).
// usage: node scan_app.cjs <base url> <out.json> <pdf>[,<pdf>...] [--timeout=ms]
// The app reads scans with its own OCR (src/pdf/ocr.ts: tesseract.js in Web Workers) and detects blanks
// (src/ui/openDocument.ts: detectFields on what openPdf({ scan }) returns); a fresh browser context per file, so its
// scan cache (IndexedDB) is empty every time.
const fs = require('fs');
const path = require('path');
const pw = require('/opt/node-tools/node_modules/playwright');

const [base, outFile, list, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const TIMEOUT = Number(opt.timeout ?? 900000);
const PDF_INPUT = 'input[type=file][accept="application/pdf,.pdf"]:not([aria-label])';

(async () => {
  const browser = await pw.chromium.launch();
  const report = [];
  try {
    for (const file of list.split(',').filter(Boolean)) {
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 880 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      const log = [];
      page.on('pageerror', (e) => log.push('PAGEERROR ' + e.message.slice(0, 300)));
      page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.push(m.type() + ' ' + m.text().slice(0, 300)); });
      const r = { file, name: path.basename(file, '.pdf') };
      try {
        await page.goto(base + '?t=' + Date.now(), { waitUntil: 'networkidle' });
        const t0 = Date.now();
        await page.locator(PDF_INPUT).setInputFiles(file);
        const progress = new Set();
        r.outcome = 'timeout';
        while (Date.now() - t0 < TIMEOUT) {
          const s = await page.evaluate(() => ({ ws: !!document.querySelector('.workspace'), hb: document.querySelector('.button-hero')?.textContent ?? null, note: document.querySelector('.hero-note')?.textContent ?? null }));
          if (s.hb && /Reading|Opening/.test(s.hb)) progress.add(s.hb);
          if (s.ws) { r.outcome = 'workspace'; break; }
          if (s.note && /PDF|password|read/i.test(s.note)) { r.outcome = 'error: ' + s.note; break; }
          await page.waitForTimeout(250);
        }
        r.secs = (Date.now() - t0) / 1000;
        r.progress = [...progress].slice(-3);
        if (r.outcome === 'workspace') {
          await page.waitForTimeout(1500);
          r.pages = await page.evaluate(() => [...document.querySelectorAll('.page[data-page]')].map((pg) => ({
            page: Number(pg.dataset.page),
            cssW: parseFloat(pg.style.width),
            cssH: parseFloat(pg.style.height),
            slots: [...pg.querySelectorAll('.slot')].map((s) => ({ id: s.id.replace(/^slot-/, ''), label: s.getAttribute('aria-label'), cls: s.className, left: parseFloat(s.style.left), top: parseFloat(s.style.top), width: parseFloat(s.style.width), height: parseFloat(s.style.height) })),
          })));
          r.slots = r.pages.reduce((n, p) => n + p.slots.length, 0);
        }
      } catch (e) {
        r.error = String(e.message || e).slice(0, 400);
      }
      r.log = log.slice(0, 20);
      report.push(r);
      console.log(JSON.stringify({ name: r.name, outcome: r.outcome, secs: r.secs, slots: r.slots, err: r.error }));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(outFile, JSON.stringify(report, null, 1));
})();
