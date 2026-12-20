// Local-only (audit): what the app's extractor makes of each PDF's own form fields, next to what detection finds.
// PDFS = paths joined by ":" ; OUT = directory for <name>.widgets.json. Coordinates: PDF points, origin top-left, y down.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { detectFields } from '../../src/engine/detect';
import { buildSegments } from '../../src/engine/textModel';
import { isOthersFor } from '../../src/engine/autofill';
import { EMPTY_PROFILE } from '../../src/engine/profile';
import { guideSteps, stepTitle } from '../../src/ui/guideSteps';

const r1 = (n: number) => Math.round(n * 10) / 10;
const nameOf = (file: string) => {
  const b = basename(file).replace(/\.pdf$/i, '');
  return b === 'form' ? basename(dirname(file)).replace(/^dl-/, '') : b;
};

test('widgets', async () => {
  const out = process.env.OUT!;
  mkdirSync(out, { recursive: true });
  for (const file of process.env.PDFS!.split(':').filter(Boolean)) {
    const bytes = new Uint8Array(readFileSync(file));
    const t0 = performance.now();
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    const t1 = performance.now();
    const det = detectFields(ex.texts);
    const t2 = performance.now();
    // Detection again without the widget rects: the printed blanks the widgets hide.
    const bare = detectFields(ex.texts.map(({ widgets: _w, ...t }) => t));
    const others = isOthersFor(det.blocks, EMPTY_PROFILE);
    const steps = guideSteps({ fields: det.fields, items: [], isOthers: others });
    const segs = ex.texts.map((t) => buildSegments(t.items, t.charWidth));
    // Raw annotations, to see what pdf.js offers beyond what extract.ts keeps (tooltips, parents, flags).
    const raw: Record<string, unknown>[] = [];
    for (let i = 0; i < doc.numPages; i++) {
      const page = await doc.getPage(i + 1);
      for (const a of (await page.getAnnotations()) as any[]) {
        if (a.subtype !== 'Widget') continue;
        raw.push({ page: i + 1, fieldType: a.fieldType, fieldName: a.fieldName, alternativeText: a.alternativeText ?? null, required: a.required ?? null, hidden: a.hidden ?? null, readOnly: a.readOnly ?? null, checkBox: a.checkBox ?? null, radioButton: a.radioButton ?? null, pushButton: a.pushButton ?? null, multiLine: a.multiLine ?? null, comb: a.comb ?? null, maxLen: a.maxLen ?? null, exportValue: a.exportValue ?? a.buttonValue ?? null, rotation: a.rotation ?? null, hasOwnCanvas: a.hasOwnCanvas ?? null, actions: a.actions ? Object.keys(a.actions) : null, textContent: a.textContent ?? null });
      }
    }
    const fieldObjects = (await (doc as any).getFieldObjects?.()) ?? null;
    const calc = (await (doc as any).getCalculationOrderIds?.()) ?? null;
    const js = (await (doc as any).getJSActions?.()) ?? null;
    const meta = (await doc.getMetadata()) as any;
    const widgets = ex.widgets.map((w) => {
      const line = segs[w.page].filter((s) => s.baseline > w.rect.y && s.baseline < w.rect.y + w.rect.h + 3);
      const left = line.filter((s) => s.right <= w.rect.x + 2).sort((a, b) => b.right - a.right)[0];
      const above = segs[w.page]
        .filter((s) => s.baseline <= w.rect.y + 2 && w.rect.y - s.baseline < 24 && s.right > w.rect.x - 4 && s.left < w.rect.x + w.rect.w)
        .sort((a, b) => b.baseline - a.baseline)[0];
      return {
        id: w.id, page: w.page + 1, type: w.type, name: w.name, kind: w.kind, tooltip: w.label, value: w.value,
        exportValue: w.exportValue ?? null, options: w.options?.length ?? 0, multiline: !!w.multiline, maxLength: w.maxLength ?? null, comb: !!w.comb, readOnly: !!w.readOnly,
        x: r1(w.rect.x), y: r1(w.rect.y), w: r1(w.rect.w), h: r1(w.rect.h),
        printedLeft: left ? left.text.trim().slice(0, 80) : null,
        printedAbove: above ? above.text.trim().slice(0, 80) : null,
      };
    });
    const types: Record<string, number> = {};
    for (const w of ex.widgets) types[w.type] = (types[w.type] ?? 0) + 1;
    const name = nameOf(file);
    const summary = {
      file: name, pages: ex.pages.length, pageSizes: ex.pages.map((p) => `${r1(p.width)}x${r1(p.height)}`),
      encrypted: !!meta?.info?.EncryptFilterName, isAcroForm: meta?.info?.IsAcroFormPresent ?? null, isXFA: meta?.info?.IsXFAPresent ?? null,
      hasDigitalSignature: ex.hasDigitalSignature, scanPages: ex.scanPages,
      widgets: ex.widgets.length, widgetTypes: types, widgetsWithTooltip: ex.widgets.filter((w) => w.label).length,
      widgetKindsKnown: ex.widgets.filter((w) => w.kind !== 'unknown').length,
      readOnlyWidgets: ex.widgets.filter((w) => w.readOnly).length,
      detectedFields: det.fields.length, steps: steps.length, fieldsIfWidgetsIgnored: bare.fields.length,
      rawWidgetAnnots: raw.length, sigFields: raw.filter((r) => r.fieldType === 'Sig').length,
      fieldObjects: fieldObjects ? Object.keys(fieldObjects).length : null, calcOrder: calc?.length ?? null, docJS: js ? Object.keys(js).length : null,
      msExtract: Math.round(t1 - t0), msDetect: Math.round(t2 - t1),
    };
    writeFileSync(`${out}/${name}.widgets.json`, JSON.stringify({ summary, widgets, raw, steps: steps.map((f) => ({ id: f.id, page: f.page + 1, kind: f.kind, source: f.source, title: stepTitle(f, det.fields), x: r1(f.rect.x), y: r1(f.rect.y), w: r1(f.rect.w) })), hiddenByWidgets: bare.fields.filter((b) => !det.fields.some((f) => f.page === b.page && Math.abs(f.rect.x - b.rect.x) < 1 && Math.abs(f.rect.y - b.rect.y) < 1)).map((f) => ({ page: f.page + 1, kind: f.kind, label: f.label, caption: f.caption ?? null, source: f.source, x: r1(f.rect.x), y: r1(f.rect.y), w: r1(f.rect.w) })) }, null, 1));
    console.log(JSON.stringify(summary));
  }
}, 600000);
