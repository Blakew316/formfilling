/**
 * The PDF's own form fields on screen must look as they do in the download: a Yes/No pair of
 * check boxes ticks only the picked box, text takes the field's own size and colour, and a
 * field's own border and fill show.
 */
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../src/pdf/extract';
import { boxChecked, boxValue, widgetFontSize, widgetLook } from '../src/ui/widgetLook';
import type { FormWidget } from '../src/engine/types';

/** One field, "Married", with a Yes box and a No box (on-values 0 and 1 with labels in /Opt, or Yes and No). */
async function buildPair(opt: boolean, value: string): Promise<Uint8Array> {
  const { PDFDocument, PDFName, PDFString } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const ctx = doc.context;
  const picture = (ops: string) => ctx.register(ctx.stream(ops, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 14, 14] }));
  const states = opt ? ['0', '1'] : ['Yes', 'No'];
  const field = ctx.obj({ FT: 'Btn', Ff: 0, T: PDFString.of('Married'), V: value, Kids: [] });
  const fieldRef = ctx.register(field);
  const kids = states.map((state, i) =>
    ctx.register(
      ctx.obj({
        Type: 'Annot',
        Subtype: 'Widget',
        Rect: [50 + i * 100, 100, 64 + i * 100, 114],
        P: page.ref,
        Parent: fieldRef,
        F: 4,
        AS: state === value ? state : 'Off',
        AP: { N: { [state]: picture('0 0 14 14 re f'), Off: picture('') } },
      }),
    ),
  );
  field.set(PDFName.of('Kids'), ctx.obj(kids));
  if (opt) field.set(PDFName.of('Opt'), ctx.obj([PDFString.of('Yes'), PDFString.of('No')]));
  page.node.set(PDFName.of('Annots'), ctx.obj(kids));
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [fieldRef] }));
  return doc.save();
}

async function widgetsOf(bytes: Uint8Array): Promise<FormWidget[]> {
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return (await extractDocument(pdfjs as never, pdf as never, bytes)).widgets;
}

describe.each([false, true])('check boxes sharing one name (labels in /Opt: %s)', (opt) => {
  it('ticks only the No box when the file says No', async () => {
    const ws = await widgetsOf(await buildPair(opt, opt ? '1' : 'No'));
    expect(ws.map((w) => boxChecked(w, w.value, ws))).toEqual([false, true]);
  });

  it('ticks only the No box once No is the field’s answer (picked, saved or reopened)', async () => {
    const ws = await widgetsOf(await buildPair(opt, 'Off'));
    expect(ws.map((w) => boxChecked(w, 'No', ws))).toEqual([false, true]);
  });

  it('ticks neither box when the file says Off', async () => {
    const ws = await widgetsOf(await buildPair(opt, 'Off'));
    expect(ws.map((w) => boxChecked(w, w.value, ws))).toEqual([false, false]);
  });

  it('ticking Yes stores Yes, which unticks No', async () => {
    const ws = await widgetsOf(await buildPair(opt, 'Off'));
    const next = boxValue(ws[0], true, ws);
    expect(next).toBe('Yes');
    expect(ws.map((w) => boxChecked(w, next, ws))).toEqual([true, false]);
    expect(boxValue(ws[0], false, ws)).toBe('');
  });
});

describe('a lone check box', () => {
  const box: FormWidget = { id: 'a', page: 0, rect: { x: 0, y: 0, w: 14, h: 14 }, name: 'Agree', type: 'checkbox', kind: 'unknown', label: '', value: 'Off', exportValue: 'Yes' };
  it('keeps any on value as ticked', () => {
    expect(boxChecked(box, 'Yes', [box])).toBe(true);
    expect(boxChecked(box, 'true', [box])).toBe(true);
    expect(boxChecked(box, 'Off', [box])).toBe(false);
    expect(boxChecked(box, '', [box])).toBe(false);
  });
});

/** Text fields with the given /DA and /MK, with no appearance, as many generators ship them. */
async function buildText(): Promise<Uint8Array> {
  const { PDFDocument, PDFName, PDFString } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const ctx = doc.context;
  const specs = [
    { name: 'Big', da: '/Helv 18 Tf 0 g', h: 20 },
    { name: 'Red', da: '/Helv 10 Tf 1 0 0 rg', h: 20 },
    { name: 'Auto', da: '/Helv 0 Tf 0 g', h: 20 },
    { name: 'Boxed', da: '/Helv 0 Tf 0 g', h: 20, mk: { BC: [0, 0, 1], BG: [1, 1, 0] }, bs: 2 },
  ];
  const refs = specs.map((s, i) => {
    const dict: Record<string, unknown> = { Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of(s.name), DA: PDFString.of(s.da), Rect: [50, 250 - i * 40, 250, 250 - i * 40 + s.h], P: page.ref, F: 4 };
    if (s.mk) dict.MK = s.mk;
    if (s.bs) dict.BS = { W: s.bs, S: 'S' };
    return ctx.register(ctx.obj(dict as never));
  });
  page.node.set(PDFName.of('Annots'), ctx.obj(refs));
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: refs, DA: PDFString.of('/Helv 0 Tf 0 g') }));
  return doc.save();
}

describe('text fields', () => {
  it('use the field’s own size even when it is most of the box', async () => {
    const [big] = await widgetsOf(await buildText());
    expect(widgetFontSize(big)).toBe(18);
  });

  it('use auto size (11pt, or 72% of a short box) when the field asks for it', async () => {
    const ws = await widgetsOf(await buildText());
    expect(widgetFontSize(ws[2])).toBe(11);
    expect(widgetFontSize({ ...ws[2], rect: { ...ws[2].rect, h: 10 } })).toBeCloseTo(7.2);
  });

  it('never take a size taller than the box', async () => {
    const [big] = await widgetsOf(await buildText());
    expect(widgetFontSize({ ...big, rect: { ...big.rect, h: 12 } })).toBe(12);
  });

  it('take the field’s text colour', async () => {
    const ws = await widgetsOf(await buildText());
    expect(widgetLook(ws[1]).color).toBe('rgb(255 0 0)');
    expect(widgetLook(ws[0]).color).toBe('rgb(0 0 0)');
  });

  it('show the field’s own border and fill', async () => {
    const ws = await widgetsOf(await buildText());
    expect(widgetLook(ws[3])).toMatchObject({ borderColor: 'rgb(0 0 255)', borderWidth: 2, background: 'rgb(255 255 0)' });
    expect(widgetLook(ws[0])).toMatchObject({ borderWidth: 0 });
    expect(widgetLook(ws[0]).background).toBeUndefined();
  });
});
