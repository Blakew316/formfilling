// Finding 3: TXR-v18, guide closed. Type in the page 2 header and, without ending the edit, press the same header's blank on page 3.
const d = require('./drive.cjs');
const port = Number(process.argv[2]);
const ids = ['p1-r0', 'p2-r0', 'p3-r0'];
const dom = (page) => page.evaluate(() => {
  const out = [];
  for (const sheet of document.querySelectorAll('[data-page]')) {
    for (const el of sheet.querySelectorAll('.item')) {
      const ta = el.querySelector('textarea');
      const r = el.getBoundingClientRect();
      const s = sheet.getBoundingClientRect();
      out.push({ page: Number(sheet.getAttribute('data-page')) + 1, item: el.getAttribute('data-item'), editing: !!ta, focused: !!ta && document.activeElement === ta, text: ta ? ta.value : (el.querySelector('.item-text')?.textContent ?? ''), left: Math.round(r.left - s.left), top: Math.round(r.top - s.top) });
    }
  }
  return out;
});
async function touchRun(out) {
  const { browser, page, errors } = await d.open(port, 'TXR-v18', { device: 'iPhone 13' });
  out.touch_guideOpened = await page.locator('.guide-sheet').count();
  await d.closeGuide(page);
  let at = await d.centre(page, 'p1-r0');
  await page.touchscreen.tap(at.x, at.y);
  await page.locator('textarea.item-input').waitFor({ timeout: 8000 });
  await page.waitForTimeout(900);
  await page.keyboard.type('12 Oak Lane', { delay: 20 });
  await page.waitForTimeout(400);
  out.touch_whileTyping = await dom(page);
  at = await d.centre(page, 'p2-r0');
  out.touch_stillEditingBeforeTap = await page.evaluate(() => document.activeElement?.tagName);
  await page.touchscreen.tap(at.x, at.y);
  await page.waitForTimeout(900);
  out.touch_afterTap = { toast: await d.toast(page), dom: await dom(page), stored: d.byBlank(await d.stored(page), ids) };
  await page.keyboard.type('Apt 4', { delay: 20 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  const st = await d.stored(page);
  out.touch_final = { stored: d.byBlank(st, ids), itemsOnP2r0: st.items.filter((it) => it.fieldId === 'p2-r0').map((it) => it.text), dom: await dom(page) };
  out.touch_errors = errors;
  await browser.close();
}
async function mouseRun(out, holdMs) {
  const { browser, page } = await d.open(port, 'TXR-v18');
  await d.clickBlank(page, 'p1-r0');
  await page.locator('textarea.item-input').waitFor({ timeout: 8000 });
  await page.keyboard.type('12 Oak Lane', { delay: 20 });
  const at = await d.centre(page, 'p2-r0');
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  if (holdMs) await page.waitForTimeout(holdMs);
  await page.mouse.up();
  await page.waitForTimeout(900);
  const afterDom = await dom(page);
  await page.keyboard.type('Apt 4', { delay: 20 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  const st = await d.stored(page);
  out[`mouse_${holdMs}ms`] = { afterPress: afterDom.filter((x) => x.page === 3), itemsOnP2r0: st.items.filter((it) => it.fieldId === 'p2-r0').map((it) => it.text), stored: d.byBlank(st, ids) };
  await browser.close();
}
(async () => {
  const out = { port };
  await touchRun(out);
  for (const ms of [0, 8, 60, 150]) await mouseRun(out, ms);
  console.log(JSON.stringify(out, null, 1));
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
