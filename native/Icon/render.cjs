// Renders native/Icon/*.svg into the AppIcon set with headless Chromium (Playwright).
// Run from the repo root: node native/Icon/render.cjs   (then: python3 native/Icon/sizes.py)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const out = path.join(dir, 'build');
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  for (const name of ['icon-ios', 'icon-ios-dark', 'icon-ios-tinted', 'icon-mac']) {
    const svg = fs.readFileSync(path.join(dir, `${name}.svg`), 'utf8');
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
    await page.screenshot({ path: path.join(out, `${name}.png`), omitBackground: true, clip: { x: 0, y: 0, width: 1024, height: 1024 } });
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
