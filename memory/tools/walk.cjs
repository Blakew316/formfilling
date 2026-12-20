// Walks Step by step through one PDF in the built app and records every step: count, page, caption, title, kind,
// the form fields ringed, the value shown live in the field, and (with --export) the downloaded PDF.
// usage: node walk.cjs <chromium|webkit|webkit-native> <name> <pdf> [--export] [--profile] [--sign] [--port=5344]
// --sign saves a drawn signature and initials first, and presses Sign or Initial at those steps instead of Skip.
// --shot=3,25 saves a screenshot of those steps (at twice the pixels) as <mode>-<name>-step<n>.png and stops after the last.
// WebKit needs PLAYWRIGHT_BROWSERS_PATH set by the caller; Chromium must run without it.
const fs = require('fs');
const path = require('path');
const pw = require('/opt/node-tools/node_modules/playwright');

const S = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad';
const OUT = `${S}/g3v/walk-out`;
fs.mkdirSync(OUT, { recursive: true });
const [mode = 'chromium', name = 'doc', pdf] = process.argv.slice(2);
const flags = new Set(process.argv.slice(5).filter((a) => a.startsWith('--')));
const port = [...flags].find((f) => f.startsWith('--port='))?.slice(7) ?? '5344';
const URL = `http://127.0.0.1:${port}/`;
const FILE = 'input[type=file][accept="application/pdf,.pdf"]:not([aria-label])';
const tag = `${mode}-${name}`;
const shots = new Set(([...flags].find((f) => f.startsWith('--shot='))?.slice(7) ?? '').split(',').filter(Boolean).map(Number));
const lastShot = Math.max(0, ...shots);

/** A made-up value for a typed step, by what the title and caption say it takes. */
function valueFor(step, i) {
  const t = `${step.caption} ${step.label}`.toLowerCase();
  if (/mm\/dd|date|birth|dob/.test(t)) return `01/${String((i % 28) + 1).padStart(2, '0')}/2025`;
  if (/social security|\bssn\b/.test(t)) return '123-45-6789';
  if (/employer identification|\bein\b/.test(t)) return '12-3456789';
  if (/phone|telephone/.test(t)) return '555-123-4567';
  if (/\bzip/.test(t)) return '12345';
  if (/e-?mail/.test(t)) return 'a@b.co';
  // Values no other text on the page holds, and none another one's start ("Zq1k" is not in "Zq10k").
  if (step.inputMode === 'numeric' || step.inputMode === 'decimal') return `9${String(i).padStart(3, '0')}7`;
  return `Zq${i}k`;
}

async function launch() {
  const native = mode === 'webkit-native';
  const type = mode.startsWith('webkit') ? pw.webkit : pw.chromium;
  const browser = await type.launch();
  const opts = mode.startsWith('webkit') ? { ...pw.devices['iPhone 13'], deviceScaleFactor: shots.size ? 2 : 1, acceptDownloads: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true };
  const ctx = await browser.newContext(opts);
  if (native) await ctx.addInitScript(() => { window.webkit = { messageHandlers: { suitup: { postMessage(m) { (window.__posts ||= []).push(m); } } } }; });
  if (flags.has('--profile') || flags.has('--sign')) {
    const profile = flags.has('--profile') ? { fullName: 'Pat Q Example', company: 'Example Co', title: 'Owner', email: 'pat@example.com', phone: '555-010-2000', street: '1 Main St', city: 'Springfield', state: 'IL', zip: '62701', dateFormat: 'us' } : {};
    await ctx.addInitScript(({ profile, sign }) => {
      if (localStorage.getItem('suitup.profiles')) return;
      let ink = null;
      if (sign) {
        const c = document.createElement('canvas');
        c.width = 300;
        c.height = 100;
        const g = c.getContext('2d');
        g.lineWidth = 6;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(10, 80);
        g.bezierCurveTo(60, -20, 120, 140, 180, 30);
        g.bezierCurveTo(220, -10, 250, 90, 290, 40);
        g.stroke();
        ink = { src: c.toDataURL('image/png'), aspect: 3 };
      }
      localStorage.setItem('suitup.v1', JSON.stringify({ profile, signature: ink, initials: ink }));
    }, { profile, sign: flags.has('--sign') });
  }
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console ' + m.text().slice(0, 200)); });
  await page.goto(URL + '?t=' + Date.now(), { waitUntil: 'networkidle' });
  if (native) await page.evaluate(() => window.suitupNative.insets('103', '106'));
  return { browser, ctx, page, errors, native };
}

/** The step on screen, as the person sees it. */
const read = (page) => page.evaluate(() => {
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  const input = document.querySelector('.guide-input:not(.guide-select)');
  const end = document.querySelector('.guide-end');
  const options = [...document.querySelectorAll('.guide-options button, .guide-choice button')].map((b) => b.textContent.trim());
  const select = document.querySelector('.guide-select');
  const cur = [...document.querySelectorAll('.widget.is-current')].map((w) => ({ id: w.id, value: w.type === 'checkbox' || w.type === 'radio' ? (w.checked ? 'on' : 'off') : w.value }));
  return {
    open: !!document.querySelector('.guide-sheet'),
    end: !!end,
    endText: end ? end.textContent.replace(/\s+/g, ' ').trim() : '',
    count: document.querySelector('.guide-count')?.textContent.trim() ?? '',
    page: document.querySelector('.guide-page')?.textContent.trim() ?? '',
    caption: document.querySelector('.guide-caption')?.textContent.trim() ?? '',
    label: document.querySelector('.guide-label')?.textContent.trim() ?? '',
    typed: vis(input),
    inputMode: input?.inputMode ?? '',
    value: input?.value ?? '',
    maxLength: input?.maxLength ?? -1,
    options,
    select: select ? [...select.options].map((o) => o.textContent.trim()).filter(Boolean) : null,
    sign: !!document.querySelector('.guide-wide'),
    check: options[0] === 'Check' && options[1] === 'Leave empty',
    cur,
    ring: document.querySelectorAll('.guide-spot, .guide-ring').length,
    focus: document.activeElement?.className || document.activeElement?.tagName || '',
  };
});

async function settle(page, before, ms = 1800) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await page.waitForTimeout(90);
    const s = await read(page);
    if (s.end || s.count !== before.count || s.label !== before.label) {
      await page.waitForTimeout(260);
      return read(page);
    }
  }
  return read(page);
}

async function press(page, text) {
  const b = page.locator('.guide-sheet button', { hasText: new RegExp(`^\\s*${text}\\s*$`) }).first();
  await b.click();
}

(async () => {
  const { browser, page, errors, native } = await launch();
  const t0 = Date.now();
  await page.locator(FILE).setInputFiles(pdf);
  await page.locator('.workspace').waitFor({ timeout: 90000 });
  await page.locator('.page canvas').first().waitFor({ timeout: 60000 }).catch(() => {});
  const openMs = Date.now() - t0;
  await page.waitForTimeout(2000);
  const status = await page.evaluate(() => document.querySelector('.panel-status')?.textContent?.trim() ?? '');
  if (!(await page.locator('.guide-sheet').count())) {
    for (const sel of ['.side-guide', '.fab-guide', '.guide-launch']) {
      const b = page.locator(sel);
      if ((await b.count()) && (await b.first().isVisible())) { await b.first().click(); break; }
    }
  }
  await page.locator('.guide-sheet').waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200);
  const steps = [];
  const seen = new Map();
  const problems = [];
  let s = await read(page);
  for (let i = 1; i <= 260 && !s.end; i++) {
    // Wait out a title still being read from the page.
    for (let k = 0; k < 20 && !s.label; k++) { await page.waitForTimeout(100); s = await read(page); }
    const rec = { n: i, count: s.count, page: s.page, caption: s.caption, label: s.label, kind: s.typed ? 'typed' : s.check ? 'check' : s.sign ? 'sign' : s.select ? 'select' : s.options.length ? 'choice' : 'other', prefill: s.value, options: s.select ?? s.options, cur: s.cur.map((c) => c.id), ring: s.ring };
    if (!s.label || /^blank$/i.test(s.label)) problems.push(`step ${i}: title "${s.label}"`);
    if (/\[\d+\]|^[fc]\d+_\d+|topmostSubform/i.test(s.label)) problems.push(`step ${i}: raw name "${s.label}"`);
    for (const c of rec.cur) {
      if (seen.has(c)) problems.push(`step ${i}: widget ${c} already in step ${seen.get(c)}`);
      seen.set(c, i);
    }
    if (shots.has(i)) {
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/${tag}-step${i}.png` });
    }
    const before = s;
    if (s.typed) {
      const v = valueFor(s, i);
      rec.typedValue = v;
      const input = page.locator('.guide-input:not(.guide-select)');
      await input.fill(v);
      await page.waitForTimeout(150);
      const live = await read(page);
      rec.live = live.cur.map((c) => c.value);
      await press(page, 'Next');
    } else if (s.check) {
      await press(page, 'Check');
      rec.picked = 'Check';
    } else if (s.select) {
      await page.locator('.guide-select').selectOption({ index: 1 });
      rec.picked = s.select[0];
    } else if (s.options.length) {
      await page.locator('.guide-options button, .guide-choice button').first().click();
      rec.picked = s.options[0];
    } else if (s.sign && flags.has('--sign')) {
      await page.locator('.guide-wide').click();
      rec.picked = 'sign';
    } else {
      await press(page, 'Skip');
      rec.picked = 'skip';
    }
    let next = await settle(page, before);
    if (!next.end && next.count === before.count && next.label === before.label) {
      // A step that holds after an answer (several may be picked; a box ticked): Next.
      rec.held = true;
      rec.after = next.cur.map((c) => c.value);
      await press(page, 'Next');
      next = await settle(page, before);
    }
    if (!next.end && next.count === before.count && next.label === before.label) {
      problems.push(`step ${i}: stuck on "${s.label}"`);
      break;
    }
    steps.push(rec);
    s = next;
    if (lastShot && i >= lastShot) break;
  }
  // The form fields as the page holds them after the walk: each choice and check answered on its own boxes.
  const boxes = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.widget')].map((w) => [w.id, w.type === 'checkbox' || w.type === 'radio' ? (w.checked ? 'on' : 'off') : w.value])));
  for (const r of steps) {
    if (r.kind !== 'choice' && r.kind !== 'check' && r.kind !== 'select') continue;
    const states = r.cur.map((id) => boxes[id]).filter((v) => v !== undefined);
    if (states.length && !states.some((v) => v && v !== 'off')) problems.push(`step ${r.n}: "${r.label}" picked ${r.picked} but its fields hold nothing`);
  }
  const statusAfter = await page.evaluate(() => document.querySelector('.panel-status')?.textContent?.trim() ?? '');
  const result = { mode, name, openMs, status, statusAfter, steps, end: s.endText, problems, errors };
  if (flags.has('--export') && s.end) {
    const posts0 = native ? await page.evaluate(() => (window.__posts || []).length) : 0;
    const dl = native ? null : page.waitForEvent('download', { timeout: 60000 });
    await page.locator('.guide-end button', { hasText: 'Download' }).click();
    await page.waitForTimeout(1200);
    // Blanks left (a signature skipped): the check before download offers to go ahead.
    const check = page.locator('.blanks .dialog-foot .button-quiet');
    if (await check.count()) {
      result.check = await page.evaluate(() => [...document.querySelectorAll('.blanks-label')].map((e) => e.textContent.trim()));
      await check.first().click();
    }
    if (dl) {
      const d = await dl;
      const file = `${OUT}/${tag}.pdf`;
      await d.saveAs(file);
      result.exported = file;
    } else {
      await page.waitForTimeout(3000);
      result.posts = await page.evaluate((n) => (window.__posts || []).slice(n).map((m) => (typeof m === 'string' ? m : JSON.stringify(m)).slice(0, 160)), posts0);
    }
  }
  fs.writeFileSync(`${OUT}/${tag}.json`, JSON.stringify(result, null, 1));
  const kinds = steps.reduce((m, r) => ((m[r.kind] = (m[r.kind] || 0) + 1), m), {});
  console.log(`${tag}: open ${openMs}ms, ${steps.length} steps ${JSON.stringify(kinds)}, end "${result.end.slice(0, 60)}", problems ${problems.length}, errors ${errors.length}${result.exported ? ', exported' : ''}${result.check ? `, left ${result.check.length}` : ''}`);
  for (const p of problems.slice(0, 12)) console.log('  ! ' + p);
  for (const e of errors.slice(0, 5)) console.log('  E ' + e);
  await browser.close();
})().catch((e) => { console.error(tag, 'FAILED', e.message); process.exit(1); });
