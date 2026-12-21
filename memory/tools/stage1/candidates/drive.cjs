// verify-spread: helpers to drive a built Suit Up in Chromium with real mouse / keyboard / touch input.
const pw = require('/opt/node-tools/node_modules/playwright');
const FILE = 'input[type=file][accept="application/pdf,.pdf"]:not([aria-label])';
const IN = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/census-in';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAAb4BS0AAAADklEQVR4nGNgYGD4D8UAEPwD/Vu6SBQAAAAASUVORK5CYII=';
async function open(port, name, { profile = null, device = null, ink = false } = {}) {
  if (/^Rental-signed/i.test(name)) throw new Error('not that one');
  const browser = await pw.chromium.launch();
  const opts = device ? { ...pw.devices[device], deviceScaleFactor: 1 } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
  const ctx = await browser.newContext(opts);
  if (profile) {
    await ctx.addInitScript((p) => {
      if (localStorage.getItem('suitup.profiles')) return;
      localStorage.setItem('suitup.v1', JSON.stringify({ profile: p.profile, signature: p.ink ? { src: p.png, aspect: 3 } : null, initials: p.ink ? { src: p.png, aspect: 3 } : null }));
    }, { profile, ink, png: PNG });
  }
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console ' + m.text().slice(0, 200)); });
  await page.goto(`http://127.0.0.1:${port}/?t=${Date.now()}`, { waitUntil: 'networkidle' });
  await page.locator(FILE).setInputFiles(`${IN}/${name}.pdf`);
  await page.locator('.workspace').waitFor({ timeout: 90000 });
  await page.locator('.page canvas').first().waitFor({ timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1500);
  return { browser, ctx, page, errors };
}

/** What autosave stored for the open document, and the saved details. */
async function stored(page, wait = 900) {
  await page.waitForTimeout(wait);
  return page.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('suitup', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = await new Promise((res, rej) => { const r = db.transaction('docData').objectStore('docData').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    db.close();
    const rec = all.find((d) => d.content) ?? { content: { items: [] } };
    const items = rec.content.items.map((it) => ({ id: it.id, type: it.type, fieldId: it.fieldId ?? null, text: it.text ?? null, page: it.page }));
    let profile = null;
    try { profile = JSON.parse(localStorage.getItem('suitup.v1') ?? 'null')?.profile ?? null; } catch {}
    return { items, skipped: rec.content.skipped ?? [], profile };
  });
}

/** Answers by blank id from stored content: null when none, the texts joined by " || " when several. */
function byBlank(st, ids) {
  const out = {};
  for (const id of ids) {
    const its = st.items.filter((it) => it.fieldId === id);
    out[id] = its.length ? its.map((it) => it.text ?? `<${it.type}>`).join(' || ') : null;
  }
  return out;
}

const toast = (page) => page.evaluate(() => document.querySelector('.toast')?.textContent.trim() ?? '');

const guide = (page) => page.evaluate(() => {
  const input = document.querySelector('.guide-input');
  return {
    open: !!document.querySelector('.guide-sheet'),
    count: document.querySelector('.guide-count')?.textContent.trim() ?? '',
    pageNo: document.querySelector('.guide-page')?.textContent.trim() ?? '',
    caption: document.querySelector('.guide-caption')?.textContent.trim() ?? '',
    label: document.querySelector('.guide-label')?.textContent.trim() ?? '',
    value: input?.value ?? '',
    current: document.querySelector('button.slot.is-current')?.id ?? '',
    toast: document.querySelector('.toast')?.textContent.trim() ?? '',
  };
});

async function openGuide(page) {
  if (await page.locator('.guide-sheet').count()) return;
  for (const sel of ['.side-guide', '.fab-guide', '.guide-launch']) {
    const b = page.locator(sel);
    if ((await b.count()) && (await b.first().isVisible())) { await b.first().click(); break; }
  }
  await page.locator('.guide-sheet').waitFor({ timeout: 15000 });
  await page.waitForTimeout(900);
}

async function closeGuide(page) {
  if (!(await page.locator('.guide-sheet').count())) return;
  await page.locator('.guide-close').click();
  await page.locator('.guide-sheet').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(700);
}

/** Brings a blank's button to the middle of the pages area and returns its centre in the viewport. */
async function centre(page, fieldId) {
  const loc = page.locator(`#slot-${fieldId}`);
  await loc.waitFor({ state: 'attached', timeout: 15000 });
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  await page.waitForTimeout(700);
  const box = await loc.boundingBox();
  if (!box) throw new Error(`blank ${fieldId} has no box`);
  // A point of the blank that is on screen: a wide blank on a zoomed phone page starts left of the screen.
  const vw = page.viewportSize()?.width ?? 1440;
  const left = Math.max(box.x, 0);
  const right = Math.min(box.x + box.width, vw);
  return { x: left + Math.min((right - left) / 2, 30), y: box.y + box.height / 2 };
}

/** A real mouse click on a blank on the page (the guide closed: it opens the blank for typing or fills it). */
async function clickBlank(page, fieldId, holdMs = 60) {
  const at = await centre(page, fieldId);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.waitForTimeout(holdMs);
  await page.mouse.up();
  await page.waitForTimeout(400);
}

/** Types an answer in a blank on the page: click it, type, Enter. */
async function typeOnPage(page, fieldId, text, { end = 'Enter' } = {}) {
  await clickBlank(page, fieldId);
  await page.locator('textarea.item-input').waitFor({ timeout: 8000 });
  await page.keyboard.type(text, { delay: 15 });
  if (end) await page.keyboard.press(end);
  await page.waitForTimeout(500);
}

/** With the guide open: makes a blank the step shown by pressing it on the page. */
async function stepAt(page, fieldId) {
  const ok = await page.evaluate((id) => { const b = document.getElementById(`slot-${id}`); if (!b) return false; b.click(); return true; }, fieldId);
  if (!ok) throw new Error(`no blank ${fieldId} on the page`);
  await page.waitForTimeout(600);
}

async function guideButton(page, text) {
  await page.locator('.guide-sheet button', { hasText: new RegExp(`^\\s*${text}\\s*$`) }).first().click();
  await page.waitForTimeout(600);
}

async function typeStep(page, value) {
  await page.locator('.guide-input').fill(value);
  await page.waitForTimeout(200);
}

const clickAria = async (page, label) => { await page.locator(`button[aria-label="${label}"]`).first().click(); await page.waitForTimeout(450); };

/** The texts of the answers on the page, per blank id, read off the DOM by where each item sits. */
async function onPage(page, ids) {
  return page.evaluate((ids) => ids.map((id) => !!document.getElementById(`slot-${id}`)), ids);
}

module.exports = { pw, IN, open, stored, byBlank, toast, guide, openGuide, closeGuide, centre, clickBlank, typeOnPage, stepAt, guideButton, typeStep, clickAria, onPage };
