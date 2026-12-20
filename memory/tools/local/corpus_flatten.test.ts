// Local-only corpus tooling: bakes each fillable form's EMPTY widget appearances into its pages and removes the form.
// ROOT = corpus directory (reads ROOT/raw/<slug>/form.pdf, writes ROOT/flat/<slug>.pdf); SLUGS = slugs joined by ",".
// Values are cleared first; an appearance is only redrawn when a value had to be cleared, the widget has none, or the
// form asks viewers to redraw them all (NeedAppearances). Hidden widgets and push buttons draw nothing. Appearances are
// mapped onto the widget rectangle as the PDF spec says (BBox through Matrix onto Rect).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  PDFArray, PDFBool, PDFButton, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFName, PDFNumber, PDFOptionList,
  PDFRadioGroup, PDFRef, PDFSignature, PDFStream, PDFTextField, concatTransformationMatrix, drawObject,
  popGraphicsState, pushGraphicsState, type PDFField, type PDFPage, type PDFWidgetAnnotation,
} from '@cantoo/pdf-lib';

const nums = (a: PDFArray | undefined): number[] | null => {
  if (!a) return null;
  const out: number[] = [];
  for (let i = 0; i < a.size(); i++) {
    const n = a.lookup(i);
    if (!(n instanceof PDFNumber)) return null;
    out.push(n.asNumber());
  }
  return out;
};

async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false } as never);
  } catch (e) {
    if (!/encrypt/i.test(String((e as Error).message))) throw e;
    return await PDFDocument.load(bytes, { updateMetadata: false, password: '' } as never);
  }
}

test('flatten', async () => {
  const root = process.env.ROOT!;
  mkdirSync(`${root}/flat`, { recursive: true });
  const report: Record<string, unknown> = {};
  for (const slug of process.env.SLUGS!.split(',').filter(Boolean)) {
    const st = { fields: 0, drawn: 0, hidden: 0, buttons: 0, cleared: 0, redrawn: 0, noAppearance: 0, orphans: 0, fixedSubtype: 0, errors: [] as string[], encrypted: false, droppedEncrypt: 0 as number | undefined };
    report[slug] = st;
    try {
      const bytes = new Uint8Array(readFileSync(`${root}/raw/${slug}/form.pdf`));
      const doc = await load(bytes);
      st.encrypted = doc.isEncrypted;
      const form = doc.getForm();
      const font = form.getDefaultFont();
      const needAll = form.acroForm.dict.lookup(PDFName.of('NeedAppearances')) === PDFBool.True;
      const pages = doc.getPages();
      const pageOf = new Map<string, PDFPage>();
      for (const p of pages) {
        const annots = p.node.Annots();
        for (let i = 0; annots && i < annots.size(); i++) {
          const r = annots.get(i);
          if (r instanceof PDFRef) pageOf.set(r.toString(), p);
        }
      }
      const findPage = (w: PDFWidgetAnnotation): PDFPage | undefined => {
        const ref = doc.context.getObjectRef(w.dict);
        if (ref && pageOf.has(ref.toString())) return pageOf.get(ref.toString());
        const P = w.P();
        return pages.find((p) => p.ref === P);
      };
      const hiddenFlag = (d: PDFDict) => {
        const f = d.lookup(PDFName.of('F'));
        const n = f instanceof PDFNumber ? f.asNumber() : 0;
        return (n & 2) !== 0 || (n & 32) !== 0;
      };
      const hasNormal = (w: PDFWidgetAnnotation) => {
        const n = w.getAppearances()?.normal;
        return n instanceof PDFStream || n instanceof PDFDict;
      };
      /** Draws one appearance stream onto its page, BBox (through Matrix) mapped onto Rect. */
      const draw = (page: PDFPage, dict: PDFDict, apRef: PDFRef): boolean => {
        const ap = doc.context.lookup(apRef);
        if (!(ap instanceof PDFStream)) return false;
        const bb = nums(ap.dict.lookup(PDFName.of('BBox')) as PDFArray | undefined);
        const m = nums(ap.dict.lookup(PDFName.of('Matrix')) as PDFArray | undefined) ?? [1, 0, 0, 1, 0, 0];
        const r = nums(dict.lookup(PDFName.of('Rect')) as PDFArray | undefined);
        if (!bb || bb.length < 4 || !r || r.length < 4 || m.length < 6) return false;
        const pts = [[bb[0], bb[1]], [bb[2], bb[1]], [bb[0], bb[3]], [bb[2], bb[3]]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
        const bx0 = Math.min(...pts.map((p) => p[0])), bx1 = Math.max(...pts.map((p) => p[0]));
        const by0 = Math.min(...pts.map((p) => p[1])), by1 = Math.max(...pts.map((p) => p[1]));
        const rx0 = Math.min(r[0], r[2]), rx1 = Math.max(r[0], r[2]), ry0 = Math.min(r[1], r[3]), ry1 = Math.max(r[1], r[3]);
        if (bx1 - bx0 <= 0 || by1 - by0 <= 0 || rx1 - rx0 <= 0 || ry1 - ry0 <= 0) return false;
        const sx = (rx1 - rx0) / (bx1 - bx0), sy = (ry1 - ry0) / (by1 - by0);
        // Appearance streams often omit /Type and /Subtype (viewers tolerate that inside an annotation); drawn
        // with Do from the page they must be form XObjects or viewers skip them.
        if (ap.dict.lookup(PDFName.of('Subtype')) !== PDFName.of('Form')) { ap.dict.set(PDFName.of('Subtype'), PDFName.of('Form')); st.fixedSubtype++; }
        if (!ap.dict.has(PDFName.of('Type'))) ap.dict.set(PDFName.of('Type'), PDFName.of('XObject'));
        const key = page.node.newXObject('FlatWidget', apRef);
        page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, sy, rx0 - sx * bx0, ry0 - sy * by0), drawObject(key), popGraphicsState());
        return true;
      };
      /** The appearance a widget shows for its current (cleared) state, or undefined when it shows nothing. */
      const appearanceRef = (field: PDFField | null, w: PDFWidgetAnnotation): PDFRef | undefined => {
        const n = w.dict.lookup(PDFName.of('AP')) instanceof PDFDict ? (w.dict.lookup(PDFName.of('AP')) as PDFDict).get(PDFName.of('N')) : undefined;
        if (n instanceof PDFRef) {
          const o = doc.context.lookup(n);
          if (o instanceof PDFStream) return n;
          if (!(o instanceof PDFDict)) return undefined;
          return pick(field, w, o);
        }
        if (n instanceof PDFDict) return pick(field, w, n);
        return undefined;
      };
      const pick = (field: PDFField | null, w: PDFWidgetAnnotation, states: PDFDict): PDFRef | undefined => {
        const v = field ? field.acroField.dict.lookup(PDFName.of('V')) : w.dict.lookup(PDFName.of('V'));
        const as = w.getAppearanceState();
        const tryKey = (k: PDFName | undefined) => (k ? states.get(k) : undefined);
        // A cleared button shows its Off state; with no Off picture it shows nothing.
        const ref = field instanceof PDFCheckBox || field instanceof PDFRadioGroup ? tryKey(PDFName.of('Off')) : tryKey(v instanceof PDFName ? v : undefined) ?? tryKey(as) ?? tryKey(PDFName.of('Off'));
        return ref instanceof PDFRef ? ref : undefined;
      };

      const fields = form.getFields();
      st.fields = fields.length;
      for (const field of fields) {
        if (field instanceof PDFButton) continue;
        const widgets = field.acroField.getWidgets();
        const noAp = widgets.some((w) => !hasNormal(w));
        try {
          if (field instanceof PDFTextField) {
            let had = false;
            try { had = !!field.getText(); } catch { had = true; }
            if (had) { field.setText(undefined); st.cleared++; }
            if (had || needAll || noAp) { field.defaultUpdateAppearances(font); st.redrawn++; }
          } else if (field instanceof PDFCheckBox) {
            if (field.isChecked()) { field.uncheck(); st.cleared++; }
            if (noAp) { field.defaultUpdateAppearances(); st.redrawn++; }
          } else if (field instanceof PDFRadioGroup) {
            if (field.getSelected()) { field.clear(); st.cleared++; }
            if (noAp) { field.defaultUpdateAppearances(); st.redrawn++; }
          } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
            const had = field.getSelected().length > 0;
            if (had) { field.clear(); st.cleared++; }
            if (had || needAll || noAp) { field.defaultUpdateAppearances(font); st.redrawn++; }
          }
        } catch (e) {
          st.errors.push(`clear ${field.getName()}: ${(e as Error).message}`);
        }
        // Make sure every button widget sits in its Off state.
        if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
          for (const w of widgets) w.setAppearanceState(PDFName.of('Off'));
        }
      }
      for (const field of fields) {
        const widgets = field.acroField.getWidgets();
        if (field instanceof PDFButton) { st.buttons += widgets.length; continue; }
        for (const w of widgets) {
          if (hiddenFlag(w.dict)) { st.hidden++; continue; }
          const page = findPage(w);
          const ref = appearanceRef(field, w);
          if (!page || !ref) { st.noAppearance++; continue; }
          try {
            if (draw(page, w.dict, ref)) st.drawn++;
            else st.noAppearance++;
          } catch (e) {
            st.errors.push(`draw ${field.getName()}: ${(e as Error).message}`);
          }
        }
      }
      for (const field of fields) {
        try { form.removeField(field); } catch (e) { st.errors.push(`remove ${field.getName()}: ${(e as Error).message}`); }
      }
      // Any widget left on a page (not reachable from the field tree) is drawn the same way and removed.
      for (const p of pages) {
        const annots = p.node.Annots();
        if (!annots) continue;
        for (let i = annots.size() - 1; i >= 0; i--) {
          const r = annots.get(i);
          const d = r instanceof PDFRef ? doc.context.lookup(r) : r;
          if (!(d instanceof PDFDict) || d.lookup(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue;
          st.orphans++;
          const ft = d.lookup(PDFName.of('FT')) ?? (d.lookup(PDFName.of('Parent')) as PDFDict | undefined)?.lookup(PDFName.of('FT'));
          const isPush = ft === PDFName.of('Btn') && ((((d.lookup(PDFName.of('Ff')) as PDFNumber | undefined)?.asNumber() ?? 0) & (1 << 16)) !== 0);
          if (!hiddenFlag(d) && !isPush && ft !== PDFName.of('Btn')) {
            try {
              const n = (d.lookup(PDFName.of('AP')) as PDFDict | undefined)?.get(PDFName.of('N'));
              if (n instanceof PDFRef && doc.context.lookup(n) instanceof PDFStream && draw(p, d, n)) st.drawn++;
            } catch (e) {
              st.errors.push(`orphan: ${(e as Error).message}`);
            }
          }
          annots.remove(i);
        }
      }
      doc.catalog.delete(PDFName.of('AcroForm'));
      // A decrypted original keeps its old /Encrypt dictionary as an unreferenced object, and its binary /O and /U
      // strings are written back unescaped (poppler then reports syntax errors). The copy is not encrypted: drop it.
      for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFDict && obj.lookup(PDFName.of('Filter')) === PDFName.of('Standard') && obj.has(PDFName.of('O')) && obj.has(PDFName.of('U'))) {
          doc.context.delete(ref);
          st.droppedEncrypt = (st.droppedEncrypt ?? 0) + 1;
        }
      }
      const outBytes = await doc.save({ updateFieldAppearances: false, addDefaultPage: false } as never);
      writeFileSync(`${root}/flat/${slug}.pdf`, outBytes);
    } catch (e) {
      st.errors.push(`fatal: ${(e as Error).message}`);
    }
    console.log(slug, JSON.stringify(st));
  }
  writeFileSync(`${root}/work/flatten-report-${Date.now()}.json`, JSON.stringify(report, null, 1));
}, 600000);
