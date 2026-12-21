// Audit: opens PDFs in the base build and records what the workspace shows and what Step by step walks.
// usage: node audit_open.cjs <chromium|webkit> <outdir> <pdf>[,<pdf>...] [--steps=N] [--profile] [--autofill] [--password=pw] [--timeout=ms]
// WebKit needs PLAYWRIGHT_BROWSERS_PATH set by the caller; Chromium runs as installed.
const fs = require('fs');
const path = require('path');
const pw = require('/opt/node-tools/node_modules/playwright');

const [browserName, outDir, list, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const BASE = 'http://127.0.0.1:5304/';
const PDF_INPUT = 'input[type=file][accept="application/pdf,.pdf"]:not([aria-label])';
const MAX_STEPS = Number(opt.steps ?? 400);
const OPEN_TIMEOUT = Number(opt.timeout ?? 120000);

const PROFILE = { fullName: 'Avery Stone', company: 'Lakeside Trading LLC', title: 'Managing Member', email: 'avery@example.com', phone: '(512) 555-0100', street: '12 Harbor Road', city: 'Austin', state: 'TX', zip: '78701', dateFormat: 'long' };

const nameOf = (file) => {
  const b = path.basename(file).replace(/\.pdf$/i, '');
  return b === 'form' ? path.basename(path.dirname(file)).replace(/^dl-/, '') : b;
};

async function snapshot(page) {
  return page.evaluate(() => {
    const q = (s) => document.querySelectorAll(s);
    const widgets = {};
    for (const w of q('.widget')) {
      const t = (w.className.match(/widget-(\w+)/) || [])[1] || '?';
      widgets[t] = (widgets[t] || 0) + 1;
    }
    const g = document.querySelector('.guide-sheet');
    return {
      workspace: !!document.querySelector('.workspace'),
      pages: q('.page').length,
      canvases: q('.page-sheet canvas').length,
      slots: q('.slot').length,
      slotsOther: q('.slot-other').length,
      slotsFilled: q('.slot.is-filled').length,
      widgets,
      widgetCount: q('.widget').length,
      notices: [...q('.notice p')].map((p) => p.textContent),
      fabGuide: !!document.querySelector('.fab-guide'),
      guideLaunch: !!document.querySelector('.guide-launch'),
      sideGuide: !!document.querySelector('.side-guide'),
      guideOpen: !!g,
      guideCount: g?.querySelector('.guide-count')?.textContent ?? null,
      guideLabel: g?.querySelector('.guide-label')?.textContent ?? null,
      toast: document.querySelector('.toast')?.textContent ?? null,
      hero: document.querySelector('.hero-note')?.textContent ?? null,
      heroButton: document.querySelector('.button-hero')?.textContent ?? null,
      dialog: [...q('[role=dialog]')].map((d) => d.getAttribute('aria-label') || d.className),
    };
  });
}

async function guideState(page) {
  return page.evaluate(() => {
    const g = document.querySelector('.guide-sheet');
    if (!g) return null;
    const input = g.querySelector('.guide-input');
    return {
      count: g.querySelector('.guide-count')?.textContent ?? null,
      page: g.querySelector('.guide-page')?.textContent ?? null,
      label: g.querySelector('.guide-label')?.textContent ?? null,
      caption: g.querySelector('.guide-caption')?.textContent ?? null,
      kind: g.querySelector('.guide-end') ? 'END' : g.querySelector('.guide-choice') ? (g.querySelector('.guide-choice').textContent.includes('Yes') ? 'yesno' : 'check') : g.querySelector('.guide-wide, .guide-ink') ? 'sign' : input && !input.hidden ? 'text' : '?',
      value: input && !input.hidden ? input.value : undefined,
      inputMode: input && !input.hidden ? input.inputMode : undefined,
    };
  });
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const isWebkit = browserName === 'webkit';
  const browser = await pw[browserName].launch();
  const ctxOpts = isWebkit ? { ...pw.devices['iPhone 13'], deviceScaleFactor: 1 } : { viewport: { width: 1360, height: 880 }, deviceScaleFactor: 1 };
  if (opt.download) ctxOpts.acceptDownloads = true;
  const report = [];
  for (const file of list.split(',').filter(Boolean)) {
    const name = nameOf(file);
    const ctx = await browser.newContext(ctxOpts);
    if (opt.profile) await ctx.addInitScript((p) => { try { if (!localStorage.getItem('suitup.v1')) localStorage.setItem('suitup.v1', JSON.stringify({ profile: p, signature: null, initials: null })); } catch {} }, PROFILE);
    const page = await ctx.newPage();
    const log = [];
    page.on('pageerror', (e) => log.push('PAGEERROR ' + e.message.slice(0, 300)));
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.push(m.type() + ' ' + m.text().slice(0, 300)); });
    const r = { name, file: path.basename(file), browser: browserName };
    try {
      await page.goto(BASE + '?t=' + Date.now(), { waitUntil: 'networkidle' });
      const t0 = Date.now();
      await page.locator(PDF_INPUT).setInputFiles(file);
      // Progress text while busy (scans), then the workspace, an error, or the password prompt.
      const progress = new Set();
      let outcome = 'timeout';
      while (Date.now() - t0 < OPEN_TIMEOUT) {
        const s = await page.evaluate(() => ({ ws: !!document.querySelector('.workspace'), hb: document.querySelector('.button-hero')?.textContent ?? null, note: document.querySelector('.hero-note')?.textContent ?? null, pwd: !!document.querySelector('input[type=password]') }));
        if (s.hb && /Reading|Opening/.test(s.hb)) progress.add(s.hb);
        if (s.ws) { outcome = 'workspace'; break; }
        if (s.pwd) { outcome = 'password'; break; }
        if (s.note && /PDF|password|read/i.test(s.note)) { outcome = 'error: ' + s.note; break; }
        await page.waitForTimeout(100);
      }
      r.outcome = outcome;
      r.msToWorkspace = Date.now() - t0;
      r.progress = [...progress];
      if (outcome === 'password') {
        await page.screenshot({ path: `${outDir}/${name}-${browserName}-password.png` });
        if (opt.password) {
          await page.locator('input[type=password]').fill(String(opt.password));
          await page.keyboard.press('Enter');
          await page.locator('.workspace').waitFor({ timeout: OPEN_TIMEOUT });
          r.outcome = 'workspace (after password)';
        }
      }
      if (r.outcome.startsWith('workspace')) {
        await page.locator('.page-sheet canvas').first().waitFor({ timeout: 30000 }).catch(() => {});
        r.msToCanvas = Date.now() - t0;
        await page.waitForTimeout(1800);
        r.open = await snapshot(page);
        await page.screenshot({ path: `${outDir}/${name}-${browserName}-open.png` });
        if (opt.slots) {
          // Every blank's box in page units (style px divided by the page's zoom), with its label; and the page sizes on screen.
          r.slotRects = await page.evaluate(() => [...document.querySelectorAll('.page')].flatMap((pg) => {
            const idx = Number(pg.dataset.page);
            return [...pg.querySelectorAll('.slot')].map((s) => ({ page: idx, label: s.getAttribute('aria-label'), cls: s.className.replace(/\s+/g, ' '), left: parseFloat(s.style.left), top: parseFloat(s.style.top), width: parseFloat(s.style.width), height: parseFloat(s.style.height), pagePx: parseFloat(pg.style.width) }));
          }));
        }
        if (opt.autofill) {
          // Auto-fill from the panel (opens the sheet on a phone first).
          const g = page.locator('.guide-close');
          if (await g.count()) { await g.click(); await page.waitForTimeout(500); }
          if (isWebkit) { await page.getByRole('button', { name: 'Details and tools' }).click(); await page.waitForTimeout(500); }
          await page.getByRole('button', { name: 'Auto-fill', exact: true }).click();
          await page.waitForTimeout(800);
          r.autofill = await snapshot(page);
          r.autofillValues = await page.evaluate(() => [...document.querySelectorAll('.widget')].filter((w) => (w.type === 'checkbox' || w.type === 'radio' ? w.checked : w.value)).map((w) => ({ label: w.getAttribute('aria-label'), value: w.type === 'checkbox' || w.type === 'radio' ? 'checked' : w.value })));
          r.autofillItems = await page.evaluate(() => document.querySelectorAll('.item').length);
          await page.screenshot({ path: `${outDir}/${name}-${browserName}-autofill.png` });
          if (isWebkit) { const c = page.locator('.side-close'); if (await c.isVisible().catch(() => false)) { await c.click(); await page.waitForTimeout(400); } }
        }
        // Step by step: open it if it is not up already, then walk it with Skip, recording every step.
        if (!r.open.guideOpen && !opt.autofill) {
          const launch = page.locator('.fab-guide:visible, .guide-launch:visible, .side-guide:visible').first();
          if (await launch.count()) { await launch.click(); await page.waitForTimeout(900); }
        }
        if (!opt.autofill) {
          const steps = [];
          const dlg = page.getByRole('dialog', { name: 'Step by step' });
          if (await dlg.count()) {
            await page.waitForTimeout(700);
            for (let i = 0; i < MAX_STEPS; i++) {
              const s = await guideState(page);
              if (!s) break;
              steps.push(s);
              if (i < 4 || s.kind === 'END') await page.screenshot({ path: `${outDir}/${name}-${browserName}-step${String(i + 1).padStart(2, '0')}.png` });
              if (s.kind === 'END') break;
              await dlg.getByRole('button', { name: 'Skip', exact: true }).click();
              await page.waitForTimeout(isWebkit ? 260 : 120);
            }
          }
          r.steps = steps;
          r.stepCount = steps.filter((s) => s.kind !== 'END').length;
        }
        // Back to the library: what the document's tile says.
        const close = page.locator('.guide-close');
        if (await close.count()) { await close.click(); await page.waitForTimeout(500); }
        if (isWebkit) { await page.getByRole('button', { name: 'Details and tools' }).click().catch(() => {}); await page.waitForTimeout(400); }
        await page.getByRole('button', { name: 'All documents' }).click({ timeout: 5000 }).catch((e) => log.push('no home button ' + e.message.slice(0, 80)));
        await page.waitForTimeout(1200);
        r.tile = await page.evaluate(() => [...document.querySelectorAll('.tile')].map((t) => t.querySelector('.status')?.textContent));
        await page.screenshot({ path: `${outDir}/${name}-${browserName}-library.png` });
      }
    } catch (e) {
      r.error = String(e.message || e).slice(0, 400);
      await page.screenshot({ path: `${outDir}/${name}-${browserName}-error.png` }).catch(() => {});
    }
    r.log = log.slice(0, 30);
    report.push(r);
    console.log(JSON.stringify({ name: r.name, outcome: r.outcome, ms: r.msToWorkspace, open: r.open && { slots: r.open.slots, widgets: r.open.widgetCount, notices: r.open.notices, guideOpen: r.open.guideOpen, fab: r.open.fabGuide || r.open.guideLaunch }, stepCount: r.stepCount, tile: r.tile, err: r.error }));
    await ctx.close();
  }
  fs.writeFileSync(`${outDir}/report-${browserName}${opt.tag ? '-' + opt.tag : ''}.json`, JSON.stringify(report, null, 1));
  await browser.close();
})();
