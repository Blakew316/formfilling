/**
 * Small PDFs with the kinds of signature dictionary real files carry (src/pdf/seal.ts tells them apart): Adobe
 * usage rights as on every IRS form, a certification, signature fields signed or waiting, form fields, a password.
 */
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, type PDFRef } from '@cantoo/pdf-lib';

export interface Spec {
  /** Adobe usage rights, as Reader-extended forms carry; 'bare' without the reference that names their transform. */
  usageRights?: boolean | 'bare';
  /** A certification signature (/Perms /DocMDP). */
  certified?: boolean;
  /** Signature fields in order; 'signed' holds a signature, 'empty' waits for one. */
  signatures?: ('signed' | 'empty')[];
  /** One signature field under a named parent, signed: the type and name come down from the parent. */
  nested?: boolean;
  text?: { name: string; value?: string; readOnly?: boolean }[];
  /** Encrypted with this user password ('' opens without one). */
  password?: string;
}

/**
 * A signature dictionary, as a signing tool writes it. Usage rights and a certification name their transform in a
 * signature reference, as Adobe writes them; `bare` leaves the reference out, as a file keeping it elsewhere would.
 */
function signature(doc: PDFDocument, transform?: 'UR3' | 'DocMDP', bare = false): PDFRef {
  const ctx = doc.context;
  const reference = transform && !bare ? { Reference: [{ Type: 'SigRef', TransformMethod: transform, TransformParams: { Type: 'TransformParams', V: '2.2', P: 2 } }] } : {};
  return ctx.register(ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: [0, 10, 20, 30], Contents: PDFHexString.of('00'.repeat(32)), ...reference }));
}

/** The PDF `spec` describes, saved as signing tools leave a file. */
export async function buildSealed(spec: Spec): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  const ctx = doc.context;
  (spec.text ?? []).forEach((t, i) => {
    const field = form.createTextField(t.name);
    if (t.value) field.setText(t.value);
    if (t.readOnly) field.enableReadOnly();
    field.addToPage(page, { x: 50, y: 700 - i * 30, width: 200, height: 20 });
  });
  (spec.signatures ?? []).forEach((kind, i) => {
    const widget = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of(`Signature${i + 1}`), Rect: [0, 0, 0, 0], F: 132, P: page.ref, ...(kind === 'signed' && { V: signature(doc) }) }));
    page.node.addAnnot(widget);
    form.acroForm.addField(widget);
  });
  if (spec.nested) {
    const parent = ctx.register(ctx.obj({ FT: 'Sig', T: PDFString.of('Signers') }));
    const kid = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', T: PDFString.of('Owner'), V: signature(doc), Parent: parent, Rect: [0, 0, 0, 0], F: 132, P: page.ref }));
    ctx.lookup(parent, PDFDict).set(PDFName.of('Kids'), ctx.obj([kid]));
    page.node.addAnnot(kid);
    form.acroForm.addField(parent);
  }
  const perms: Record<string, PDFRef> = {};
  if (spec.usageRights) perms.UR3 = signature(doc, 'UR3', spec.usageRights === 'bare');
  if (spec.certified) perms.DocMDP = signature(doc, 'DocMDP');
  if (Object.keys(perms).length) doc.catalog.set(PDFName.of('Perms'), ctx.obj(perms));
  if (spec.password !== undefined) doc.encrypt({ userPassword: spec.password, ownerPassword: 'owner' });
  // Signing tools write signature dictionaries as plain objects (their byte offsets are signed), never packed.
  return doc.save({ useObjectStreams: false });
}
