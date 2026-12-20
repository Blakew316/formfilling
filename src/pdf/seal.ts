/**
 * Whether a PDF is digitally signed: carries a signature that editing the file would break, such as a
 * finished DocuSign copy or a certified Adobe document.
 *
 * Adobe usage rights (/Perms /UR3), which every IRS form carries so the free Reader can save it filled in,
 * are a byte-range signature too, so the raw bytes alone cannot tell the two apart and a blank W-9 would
 * read as signed. The document's catalog can: a signature field that holds a signature, or a certification
 * (/Perms /DocMDP), is a seal; usage rights are not. The raw scan stays the answer only for a file whose
 * catalog cannot be read. Runs in the browser and in Node (tests). A file whose only signature dictionaries
 * are usage rights is decided from its bytes; pdf-lib is loaded only for a file holding some other signature.
 */
import type { PDFArray as PdfArray, PDFDict as PdfDict, PDFDocument as PdfDocument, PDFObject } from '@cantoo/pdf-lib';
import { ascii, objectAround, offsetsFromEnd } from './rawPdf';

type PdfLib = typeof import('@cantoo/pdf-lib');

export interface SealInfo {
  /** A signature field holds a signature, or the document is certified: editing voids it. */
  sealed: boolean;
  /** Adobe usage rights (/Perms /UR or /UR3). A fact about the file, shown nowhere: filling such a form is what it is for. */
  usageRights: boolean;
  /**
   * Full names of the file's editable text and choice fields that are still empty, when its fields were read
   * (only files holding a signature dictionary are), so a signed file with blanks left is not called finished.
   */
  emptyFields?: string[];
}

/** A signed file's fields still empty once `formValues` (by field name) are in; undefined for an unsigned or unread file. */
export function emptyAfter(seal: SealInfo, formValues: Readonly<Record<string, string>>): number | undefined {
  return seal.sealed ? seal.emptyFields?.filter((name) => !formValues[name]?.trim()).length : undefined;
}

/** "/ByteRange", the key every signature dictionary has. */
const BYTE_RANGE = ascii('/ByteRange');
/** How far a signature dictionary may run on either side of its /ByteRange: its /Contents holds the signature in hex. */
const SIG_REACH = 1 << 20;

/**
 * True when the raw file holds a signature dictionary: a signature, or Adobe usage rights. The key is always
 * plain text, even in encrypted files, because it locates the signed bytes in the file. Searched from the end,
 * where incremental signatures are written.
 */
export function hasSignatureSeal(bytes: Uint8Array): boolean {
  return !offsetsFromEnd(bytes, BYTE_RANGE).next().done;
}

/**
 * True when every signature dictionary in the file is Adobe usage rights: its reference names the UR3 (or UR)
 * transform, which only usage rights use. Such a file (every IRS form) holds no signature of a person and no
 * certification, so it is not sealed, and saying so needs no parse. Signature dictionaries are never compressed,
 * since their bytes are what is signed. Whatever this cannot show (a dictionary it cannot find the ends of, a
 * reference kept in another object) answers false, and the catalog decides.
 */
export function onlyUsageRights(bytes: Uint8Array): boolean {
  let any = false;
  for (const at of offsetsFromEnd(bytes, BYTE_RANGE)) {
    const dict = objectAround(bytes, at, SIG_REACH);
    if (!dict || !/\/TransformMethod\s*\/UR3?(?![^\s()<>[\]{}/%])/.test(dict)) return false;
    any = true;
  }
  return any;
}

/**
 * Reads whether the file is signed. `password` opens an encrypted file's object streams; without it the catalog
 * is read undecrypted (names and numbers, all this needs, are never encrypted).
 */
export async function readSeal(bytes: Uint8Array, password?: string): Promise<SealInfo> {
  if (!hasSignatureSeal(bytes)) return { sealed: false, usageRights: false };
  if (onlyUsageRights(bytes)) return { sealed: false, usageRights: true };
  try {
    const lib = await import('@cantoo/pdf-lib');
    return fromCatalog(lib, await load(lib, bytes, password));
  } catch {
    // A catalog that cannot be read: the signature dictionary found in the bytes is all there is to go on.
    return { sealed: true, usageRights: false };
  }
}

async function load(lib: PdfLib, bytes: Uint8Array, password?: string): Promise<PdfDocument> {
  const options = { updateMetadata: false, throwOnInvalidObject: false };
  try {
    // Ignored for an unencrypted file; '' opens one that is only restricted.
    return await lib.PDFDocument.load(bytes, { ...options, password: password ?? '' });
  } catch {
    return lib.PDFDocument.load(bytes, { ...options, ignoreEncryption: true });
  }
}

/** What a field passes on to the fields under it (ISO 32000 12.7.3.1: name parts, type, flags and value inherit). */
interface Inherited {
  name: string;
  type?: string;
  flags: number;
  value?: PDFObject;
}

/** Fields nest at most this deep; deeper is a damaged or looping tree. */
const MAX_DEPTH = 32;

function fromCatalog(lib: PdfLib, doc: PdfDocument): SealInfo {
  const { PDFArray, PDFDict, PDFName, PDFNumber } = lib;
  const key = (dict: PdfDict, name: string) => dict.lookup(PDFName.of(name));
  const perms = key(doc.catalog, 'Perms');
  const has = (name: string) => perms instanceof PDFDict && perms.has(PDFName.of(name));
  let sealed = has('DocMDP');
  const usageRights = has('UR3') || has('UR');
  const emptyFields: string[] = [];
  const seen = new Set<PdfDict>();

  const walk = (list: PdfArray, parent: Inherited, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    for (let i = 0; i < list.size(); i++) {
      const field = list.lookup(i);
      if (!(field instanceof PDFDict) || seen.has(field)) continue;
      seen.add(field);
      const part = text(lib, field.lookup(PDFName.of('T')));
      const ft = key(field, 'FT');
      const ff = key(field, 'Ff');
      const here: Inherited = {
        name: part === undefined ? parent.name : parent.name ? `${parent.name}.${part}` : part,
        type: ft instanceof PDFName ? ft.asString() : parent.type,
        flags: ff instanceof PDFNumber ? ff.asNumber() : parent.flags,
        value: field.has(PDFName.of('V')) ? key(field, 'V') : parent.value,
      };
      const kids = key(field, 'Kids');
      // Kids with names of their own are fields; kids without are this field's widgets.
      if (kids instanceof PDFArray && kids.asArray().some((_, k) => isNamed(lib, kids.lookup(k)))) {
        walk(kids, here, depth + 1);
        continue;
      }
      // Every signature field counts, so a signature added in a later revision is found too.
      if (here.type === '/Sig' && here.value instanceof PDFDict) sealed = true;
      else if ((here.type === '/Tx' || here.type === '/Ch') && !(here.flags & 1) && isEmpty(lib, here.value)) emptyFields.push(here.name);
    }
  };
  const form = key(doc.catalog, 'AcroForm');
  const fields = form instanceof PDFDict ? key(form, 'Fields') : undefined;
  if (fields instanceof PDFArray) walk(fields, { name: '', flags: 0 }, 0);
  return { sealed, usageRights, emptyFields };
}

function isNamed(lib: PdfLib, obj: PDFObject | undefined): boolean {
  return obj instanceof lib.PDFDict && obj.has(lib.PDFName.of('T'));
}

function text(lib: PdfLib, obj: PDFObject | undefined): string | undefined {
  return obj instanceof lib.PDFString || obj instanceof lib.PDFHexString ? obj.decodeText() : undefined;
}

/** No value, or only blank text (a choice field's value may be a list). */
function isEmpty(lib: PdfLib, value: PDFObject | undefined): boolean {
  if (value === undefined || value === lib.PDFNull) return true;
  if (value instanceof lib.PDFArray) return value.asArray().every((_, i) => isEmpty(lib, value.lookup(i)));
  const s = text(lib, value);
  return s !== undefined && !s.trim();
}
