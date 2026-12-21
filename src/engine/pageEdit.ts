/**
 * Writes a page plan (src/engine/pages.ts) into the PDF file: pages turned, removed, reordered,
 * inserted blank or copied from another PDF.
 *
 * The document is edited in place, so its form, bookmarks and metadata survive. The page tree is
 * rebuilt flat with inherited page settings pushed down to each page. Afterwards everything the
 * new page list no longer uses is dropped from the file, so a deleted page's content does not
 * linger inside the saved bytes, and form fields whose widgets sat on deleted pages are removed.
 * Inserted pages bring their form fields along, renamed when a name is already taken.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFObjectCopier,
  PDFPage,
  PDFPageLeaf,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFContext,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { formatTurned, parseTurned, TURNED_KEY, type PageSource } from './pages';

const TYPE = PDFName.of('Type');
const PAGE = PDFName.of('Page');
const PAGES = PDFName.of('Pages');
const KIDS = PDFName.of('Kids');
const COUNT = PDFName.of('Count');
const PARENT = PDFName.of('Parent');
const ANNOTS = PDFName.of('Annots');
const SUBTYPE = PDFName.of('Subtype');
const WIDGET = PDFName.of('Widget');
const ACROFORM = PDFName.of('AcroForm');
const FIELDS = PDFName.of('Fields');
const ROTATE = PDFName.of('Rotate');
const P = PDFName.of('P');
const T = PDFName.of('T');

async function load(bytes: Uint8Array, role: 'source' | 'insert'): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (cause) {
    const locked = /encrypt/i.test(String(cause));
    const what = role === 'insert' ? 'That PDF' : 'This PDF';
    throw new Error(locked ? `${what} is password-protected.` : `${what} couldn’t be read. It may be damaged.`, { cause });
  }
}

function annotRefs(context: PDFContext, leaf: PDFDict): PDFRef[] {
  const annots = context.lookupMaybe(leaf.get(ANNOTS), PDFArray);
  return annots ? annots.asArray().filter((a): a is PDFRef => a instanceof PDFRef) : [];
}

function isWidget(dict: PDFDict): boolean {
  return dict.get(SUBTYPE) === WIDGET;
}

function decodeName(value: PDFObject | undefined): string | undefined {
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : undefined;
}

/** The topmost field above a widget, following /Parent links. */
function rootField(context: PDFContext, ref: PDFRef): PDFRef {
  let current = ref;
  for (let depth = 0; depth < 32; depth++) {
    const parent = context.lookupMaybe(current, PDFDict)?.get(PARENT);
    if (!(parent instanceof PDFRef)) break;
    current = parent;
  }
  return current;
}

/** Ensures the target has a form, carrying over the inserted file's default appearance settings where the target has none. */
function formDict(doc: PDFDocument, donor: PDFDocument): PDFDict {
  const context = doc.context;
  let form = context.lookupMaybe(doc.catalog.get(ACROFORM), PDFDict);
  if (!form) {
    form = context.obj({ Fields: [] });
    doc.catalog.set(ACROFORM, context.register(form));
  }
  const theirs = donor.context.lookupMaybe(donor.catalog.get(ACROFORM), PDFDict);
  if (theirs) {
    const copier = PDFObjectCopier.for(donor.context, context);
    for (const key of ['DA', 'DR', 'NeedAppearances']) {
      const name = PDFName.of(key);
      const value = theirs.get(name);
      if (value && !form.has(name)) form.set(name, copier.copy(value));
    }
  }
  if (!context.lookupMaybe(form.get(FIELDS), PDFArray)) form.set(FIELDS, context.obj([]));
  return form;
}

/** Adds the form fields of inserted pages to the document's form, renaming any whose name is already used. */
function adoptFields(doc: PDFDocument, donor: PDFDocument, pages: PDFPage[]): void {
  const context = doc.context;
  const roots = new Map<string, PDFRef>();
  for (const page of pages) {
    for (const ref of annotRefs(context, page.node)) {
      const widget = context.lookupMaybe(ref, PDFDict);
      if (!widget || !isWidget(widget)) continue;
      // The copy still points at the donor's page; point it at the inserted one.
      widget.set(P, page.ref);
      const root = rootField(context, ref);
      roots.set(root.toString(), root);
    }
  }
  if (!roots.size) return;
  const fields = context.lookup(formDict(doc, donor).get(FIELDS), PDFArray);
  const taken = new Set(fields.asArray().map((r) => decodeName(context.lookupMaybe(r, PDFDict)?.get(T))).filter(Boolean) as string[]);
  for (const root of roots.values()) {
    const dict = context.lookupMaybe(root, PDFDict);
    if (!dict) continue;
    const name = decodeName(dict.get(T));
    if (name && taken.has(name)) {
      let n = 2;
      while (taken.has(`${name}_${n}`)) n++;
      dict.set(T, PDFHexString.fromText(`${name}_${n}`));
      taken.add(`${name}_${n}`);
    } else if (name) taken.add(name);
    fields.push(root);
  }
}

/**
 * Drops form fields whose widgets are no longer on any page.
 * A field is kept while at least one of its widgets is still annotated on a page.
 * Also used when redacted pages lose their widgets (src/engine/redact.ts).
 */
export function pruneFields(context: PDFContext, form: PDFDict, onPage: Set<string>): void {
  const keep = (ref: PDFObject, depth: number): boolean => {
    if (!(ref instanceof PDFRef) || depth > 32) return true;
    const dict = context.lookupMaybe(ref, PDFDict);
    if (!dict) return false;
    const kids = context.lookupMaybe(dict.get(KIDS), PDFArray);
    if (kids) {
      const left = kids.asArray().filter((k) => keep(k, depth + 1));
      if (left.length !== kids.size()) dict.set(KIDS, context.obj(left));
      if (left.length) return true;
    }
    return isWidget(dict) ? onPage.has(ref.toString()) : !kids;
  };
  const fields = context.lookupMaybe(form.get(FIELDS), PDFArray);
  if (!fields) return;
  const left = fields.asArray().filter((f) => keep(f, 0));
  if (left.length !== fields.size()) form.set(FIELDS, context.obj(left));
}

/**
 * Removes every object the document no longer reaches. Pages and page-tree nodes that are not part
 * of the new page list are cut off first: links, bookmarks or widgets pointing at them become null,
 * so a deleted page cannot be kept alive (and kept in the file) by a stray reference. References to
 * objects that do not exist become null too, so readers do not trip over them after renumbering.
 */
function collectGarbage(context: PDFContext, keepPages: Set<string>, rootPages: PDFRef): void {
  const cut = new Set<string>();
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    const type = obj.get(TYPE);
    const key = ref.toString();
    if ((type === PAGE && !keepPages.has(key)) || (type === PAGES && key !== rootPages.toString())) cut.add(key);
  }
  const reached = new Set<string>();
  // A reference to a cut page, or to an object the file never had (some writers emit "0 0 R"), points nowhere.
  const dead = (v: PDFObject) => v instanceof PDFRef && (cut.has(v.toString()) || context.lookup(v) === undefined);
  const visit = (obj: PDFObject | undefined): void => {
    if (!obj) return;
    if (obj instanceof PDFRef) {
      const key = obj.toString();
      if (reached.has(key)) return;
      reached.add(key);
      visit(context.lookup(obj));
    } else if (obj instanceof PDFDict) {
      for (const [k, v] of obj.entries()) {
        if (!dead(v)) visit(v);
        else if (k === PARENT) obj.delete(k);
        else obj.set(k, PDFNull);
      }
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) {
        const v = obj.get(i);
        if (dead(v)) obj.set(i, PDFNull);
        else visit(v);
      }
    } else if (obj instanceof PDFStream) visit(obj.dict);
  };
  const { Root, Info, Encrypt } = context.trailerInfo;
  visit(Root);
  visit(Info);
  visit(Encrypt);
  for (const [ref] of context.enumerateIndirectObjects()) if (!reached.has(ref.toString())) context.delete(ref);
}

/** Pages (0-based) the file lists as turned by hand (TURNED_KEY in its document information). */
function turnedByHand(doc: PDFDocument): Set<number> {
  const info = doc.context.lookup(doc.context.trailerInfo.Info);
  return parseTurned(info instanceof PDFDict ? decodeName(info.lookup(PDFName.of(TURNED_KEY))) : undefined);
}

/** Number of pages in a PDF about to be inserted. Throws an Error fit to show when it cannot be read. */
export async function countPages(bytes: Uint8Array): Promise<number> {
  return (await load(bytes, 'insert')).getPageCount();
}

/**
 * Returns the PDF rebuilt to `plan`. `insert` is the PDF whose pages `{ from: 'insert' }` entries refer to.
 * Throws an Error with a message fit to show when a file cannot be opened for writing.
 * `keepDates` leaves the file's dates as they were, so the same file and plan always give the same
 * bytes: a scan turned upright on import is then recognised as the same file when brought in again.
 */
export async function applyPagePlan(bytes: Uint8Array, plan: PageSource[], insert?: Uint8Array, opts: { keepDates?: boolean } = {}): Promise<Uint8Array> {
  if (!plan.length) throw new Error('A document needs at least one page.');
  const doc = await load(bytes, 'source');
  const context = doc.context;
  const original = doc.getPages();
  const used = plan.flatMap((p) => (p.from === 'doc' ? [p.index] : []));
  if (new Set(used).size !== used.length || used.some((i) => !original[i])) throw new Error('Page plan does not match the document.');

  let donor: PDFDocument | undefined;
  let copied: PDFPage[] = [];
  const wanted = plan.flatMap((p) => (p.from === 'insert' ? [p.index] : []));
  if (wanted.length) {
    if (!insert) throw new Error('No PDF to insert.');
    donor = await load(insert, 'insert');
    const count = donor.getPageCount();
    if (wanted.some((i) => i >= count)) throw new Error('Page plan does not match the inserted PDF.');
    copied = await doc.copyPages(donor, wanted);
  }

  const leaves: PDFPage[] = [];
  let next = 0;
  for (const source of plan) {
    if (source.from === 'doc') {
      const page = original[source.index];
      // The tree is about to be flattened, so anything the page inherits must live on the page itself.
      for (const key of PDFPageLeaf.InheritableEntries) {
        const name = PDFName.of(key);
        const value = page.node.getInheritableAttribute(name);
        if (value && !page.node.has(name)) page.node.set(name, value);
      }
      if (source.turn) page.node.set(ROTATE, PDFNumber.of((((page.getRotation().angle + source.turn) % 360) + 360) % 360));
      leaves.push(page);
    } else if (source.from === 'blank') {
      const page = PDFPage.create(doc);
      page.setSize(source.width, source.height);
      leaves.push(page);
    } else leaves.push(copied[next++]);
  }

  const rootRef = doc.catalog.get(PAGES) as PDFRef;
  const root = doc.catalog.Pages();
  root.set(KIDS, context.obj(leaves.map((p) => p.ref)));
  root.set(COUNT, PDFNumber.of(leaves.length));
  for (const key of PDFPageLeaf.InheritableEntries) root.delete(PDFName.of(key));
  for (const page of leaves) page.node.setParent(rootRef);
  // pdf-lib caches the page list; it is stale after the tree is rewritten by hand.
  const cached = doc as unknown as { pageCache?: { invalidate(): void }; pageCount?: number };
  cached.pageCache?.invalidate();
  cached.pageCount = undefined;

  if (donor && copied.length) adoptFields(doc, donor, copied);
  const form = context.lookupMaybe(doc.catalog.get(ACROFORM), PDFDict);
  if (form) pruneFields(context, form, new Set(leaves.flatMap((p) => annotRefs(context, p.node).map(String))));

  // Pages turned by hand keep that mark wherever they move, inserted ones included, so none is turned back to its text.
  const before = turnedByHand(doc);
  const theirs = donor ? turnedByHand(donor) : new Set<number>();
  const turned = plan.flatMap((p, k) => ((p.from === 'doc' && (p.byHand || before.has(p.index))) || (p.from === 'insert' && theirs.has(p.index)) ? [k] : []));

  collectGarbage(context, new Set(leaves.map((p) => p.ref.toString())), rootRef);
  // keepDates leaves the modification date as it was, so the same file and plan give the same bytes; the
  // document information is made if the file had none either way.
  if (!opts.keepDates) doc.setModificationDate(new Date());
  const info = context.lookupMaybe(context.trailerInfo.Info, PDFDict) ?? newInfo(context);
  if (turned.length) info.set(PDFName.of(TURNED_KEY), PDFString.of(formatTurned(turned)));
  else info.delete(PDFName.of(TURNED_KEY));
  return doc.save({ updateFieldAppearances: false, addDefaultPage: false });
}

/** A new, empty document information dictionary, set in the trailer. */
function newInfo(context: PDFDocument['context']): PDFDict {
  const info = context.obj({});
  context.trailerInfo.Info = context.register(info);
  return info;
}
