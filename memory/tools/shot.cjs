// Renders the Texas lease application (TXR v18, the form in the owner's screenshots) in a given build, on an
// emulated iPhone in the native app's mode, and saves: the document view, then Step by step at steps 1-3 and 6.
// usage: PLAYWRIGHT_BROWSERS_PATH=$SP/pw node shot.cjs <distDir> <pdf> <outPrefix> [port]
const fs = require('fs');
const path = require('path');
const http = require('http');
const pw = require('/opt/node-tools/node_modules/playwright');

const [dist, pdf, out, port = '5391'] = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.traineddata': 'application/octet-stream', '.gz': 'application/gzip' };
const FILE = 'input[type=file][accept="application/pdf,.pdf"]:not([aria-label])';

const server = http.createServer((req, res) => {
  let p = path.normalize(path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!p.startsWith(dist)) return void res.writeHead(403).end();
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] ?? 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});

const sheetText = (page) => page.evaluate(() => (document.querySelector('.guide-sheet')?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 220));

(async () => {
  await new Promise((r) => server.listen(Number(port), '127.0.0.1', r));
  const browser = await pw.webkit.launch();
  const ctx = await browser.newContext({ ...pw.devices['iPhone 13'] });
  await ctx.addInitScript(() => { window.webkit = { messageHandlers: { suitup: { postMessage(m) { (window.__posts ||= []).push(m); } } } }; });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/?t=${Date.now()}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => window.suitupNative?.insets?.('103', '106'));
  await page.locator(FILE).setInputFiles(pdf);
  await page.locator('.workspace').waitFor({ timeout: 90000 });
  await page.locator('.page canvas').first().waitFor({ timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${out}-doc.png` });
  for (const sel of ['.side-guide', '.fab-guide', '.guide-launch']) {
    const b = page.locator(sel);
    if ((await b.count()) && (await b.first().isVisible())) { await b.first().click(); break; }
  }
  await page.locator('.guide-sheet').waitFor({ timeout: 15000 });
  await page.waitForTimeout(1800);
  const log = [];
  for (let step = 1; step <= 6; step++) {
    if ([1, 2, 3, 6].includes(step)) {
      await page.screenshot({ path: `${out}-step${step}.png` });
      log.push(`step ${step}: ${await sheetText(page)}`);
    }
    const skip = page.locator('.guide-sheet button', { hasText: /^\s*Skip\s*$/ }).first();
    if (!(await skip.count())) break;
    await skip.click();
    await page.waitForTimeout(1500);
  }
  console.log(log.join('\n'));
  await browser.close();
  server.close();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
