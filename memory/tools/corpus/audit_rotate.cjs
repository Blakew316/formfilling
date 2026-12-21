// Audit: open a sideways PDF, rotate page 1 left from the page strip, and count blanks before and after.
// usage: node audit_rotate.cjs <pdf> <outdir>
const pw = require('/opt/node-tools/node_modules/playwright');
const [file, outDir] = process.argv.slice(2);
(async () => {
  const browser = await pw.chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 880 }, deviceScaleFactor: 1 })).newPage();
  await page.goto('http://127.0.0.1:5304/?t=' + Date.now(), { waitUntil: 'networkidle' });
  await page.locator('input[type=file][accept="application/pdf,.pdf"]:not([aria-label])').setInputFiles(file);
  await page.locator('.workspace').waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  const count = () => page.evaluate(() => ({ slots: document.querySelectorAll('.slot').length, p1: document.querySelectorAll('.page[data-page="0"] .slot').length, note: document.querySelector('.side-status, .blank-status')?.textContent ?? null }));
  const before = await count();
  await page.getByRole('button', { name: 'Show pages' }).click();
  await page.waitForTimeout(800);
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Rotate page 1 left' }).click();
  let after = before;
  for (let i = 0; i < 100; i++) { await page.waitForTimeout(200); after = await count(); if (after.p1 > 0) break; }
  const ms = Date.now() - t0;
  await page.screenshot({ path: `${outDir}/rot90-after-rotate-left.png` });
  console.log(JSON.stringify({ before, after, ms, toast: await page.evaluate(() => document.querySelector('.toast')?.textContent ?? null) }));
  await browser.close();
})();
