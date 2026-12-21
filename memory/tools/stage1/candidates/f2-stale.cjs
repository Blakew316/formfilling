// Finding 2: TXR-v18 typed on the page, nothing saved: the header's copies after an edit, a clear and a retype; undo steps.
const d = require('./drive.cjs');
const port = Number(process.argv[2]);
const ids = ['p1-r0', 'p2-r0', 'p3-r0'];
const itemOf = async (page, fieldId) => (await d.stored(page, 700)).items.find((it) => it.fieldId === fieldId)?.id;
async function editItem(page, itemId, keys) {
  const loc = page.locator(`.item[data-item="${itemId}"]`);
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(500);
  await loc.dblclick();
  await page.locator('textarea.item-input').waitFor({ timeout: 8000 });
  await keys();
  await page.waitForTimeout(500);
}
(async () => {
  const out = { port };
  {
    const { browser, page, errors } = await d.open(port, 'TXR-v18');
    await d.typeOnPage(page, 'p1-r0', '12 Oak Lane');
    out.typed = { toast: await d.toast(page), answers: d.byBlank(await d.stored(page), ids) };
    let id = await itemOf(page, 'p1-r0');
    await editItem(page, id, async () => { await page.keyboard.press('End'); await page.keyboard.type(' Apt 4', { delay: 15 }); await page.keyboard.press('Enter'); });
    out.edited = { toast: await d.toast(page), answers: d.byBlank(await d.stored(page), ids) };
    id = await itemOf(page, 'p1-r0');
    await editItem(page, id, async () => { await page.keyboard.press('Control+a'); await page.keyboard.press('Backspace'); await page.keyboard.press('Enter'); });
    out.cleared = { toast: await d.toast(page), answers: d.byBlank(await d.stored(page), ids) };
    // deselect whatever is selected, then type again in the page 2 header
    await page.keyboard.press('Escape');
    await page.waitForTimeout(5200); // let the earlier toast go
    await d.typeOnPage(page, 'p1-r0', '99 Elm Road');
    out.again = { toast: await d.toast(page), answers: d.byBlank(await d.stored(page), ids) };
    out.errors = errors;
    await browser.close();
  }
  // Undo: typed answer and its copies.
  {
    const { browser, page } = await d.open(port, 'TXR-v18');
    await d.typeOnPage(page, 'p1-r0', '12 Oak Lane');
    await page.keyboard.press('Escape');
    out.undo0 = d.byBlank(await d.stored(page), ids);
    await d.clickAria(page, 'Undo');
    out.undo1 = d.byBlank(await d.stored(page), ids);
    await d.clickAria(page, 'Undo');
    out.undo2 = d.byBlank(await d.stored(page), ids);
    out.undoDisabledAfter2 = await page.locator('button[aria-label="Undo"]').first().isDisabled();
    await browser.close();
  }
  console.log(JSON.stringify(out, null, 1));
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
