// Findings 4 and 6: Inova (name typed at the top), TXR-2007 (Home Phone, then corrected), nothing saved.
const d = require('./drive.cjs');
const port = Number(process.argv[2]);
(async () => {
  const out = { port };
  {
    const ids = ['p0-r0', 'p0-r33', 'p0-r37', 'p0-r42', 'p0-r53'];
    const { browser, page, errors } = await d.open(port, 'pr-med-inova');
    await d.openGuide(page);
    out.inova_stepsBefore = (await d.guide(page)).count;
    await d.closeGuide(page);
    await d.typeOnPage(page, 'p0-r0', 'Stone, Avery Q');
    const st = await d.stored(page);
    out.inova_typed = { toast: await d.toast(page), answers: d.byBlank(st, ids), savedName: st.profile?.fullName };
    await page.keyboard.press('Escape');
    await d.openGuide(page);
    out.inova_stepsAfter = (await d.guide(page)).count;
    const slots = await d.onPage(page, ['p0-r53', 'p0-r33']);
    out.inova_blanksLeft = { 'p0-r53': slots[0], 'p0-r33': slots[1] };
    if (slots[0]) {
      await d.stepAt(page, 'p0-r53');
      const g = await d.guide(page);
      await d.guideButton(page, 'Next');
      out.inova_patientName = { label: g.label, value: g.value, after: d.byBlank(await d.stored(page), ['p0-r53']) };
    }
    if (slots[1]) {
      await d.stepAt(page, 'p0-r33');
      const g = await d.guide(page);
      await d.guideButton(page, 'Next');
      out.inova_provider = { label: g.label, value: g.value, after: d.byBlank(await d.stored(page), ['p0-r33']) };
    }
    out.inova_errors = errors;
    await browser.close();
  }
  {
    const ids = ['p0-r11', 'p0-r12', 'p0-r13', 'p0-r26'];
    const { browser, page, errors } = await d.open(port, 'TXR-2007');
    await d.typeOnPage(page, 'p0-r11', '512-555-0100');
    let st = await d.stored(page);
    out.txr_typed = { toast: await d.toast(page), answers: d.byBlank(st, ids), savedPhone: st.profile?.phone };
    // Correct the Home Phone on the page.
    const id = st.items.find((it) => it.fieldId === 'p0-r11')?.id;
    const loc = page.locator(`.item[data-item="${id}"]`);
    await loc.dblclick();
    await page.locator('textarea.item-input').waitFor({ timeout: 8000 });
    await page.keyboard.press('Control+a');
    await page.keyboard.type('512-555-0199', { delay: 15 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    st = await d.stored(page);
    out.txr_corrected = { answers: d.byBlank(st, ids), savedPhone: st.profile?.phone };
    await page.keyboard.press('Escape');
    await d.openGuide(page);
    if ((await d.onPage(page, ['p0-r13']))[0]) {
      await d.stepAt(page, 'p0-r13');
      const g = await d.guide(page);
      out.txr_mobileStep = { label: g.label, value: g.value };
      await d.guideButton(page, 'Skip');
      out.txr_mobileSkipped = d.byBlank(await d.stored(page), ['p0-r13']);
    } else out.txr_mobileStep = 'Mobile/Pager is not a blank any more (already filled)';
    out.txr_errors = errors;
    await browser.close();
  }
  console.log(JSON.stringify(out, null, 1));
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
