/**
 * Facts read straight from a PDF's bytes, without parsing the file: pdf.js keeps its parse in its worker and reports
 * only some of what it reads, and pdf-lib is large to load and slow to parse a whole file on a phone. Each reader
 * here answers only what the bytes show for certain; callers fall back to a parser when it cannot tell.
 */

/** A keyword or name as the bytes spell it. */
export function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

/** Where `needle` occurs in `bytes` at or after `stop`, last first: signatures and later revisions are written at the end. */
export function* offsetsFromEnd(bytes: Uint8Array, needle: Uint8Array, stop = 0): Generator<number> {
  const first = needle[0];
  for (let i = bytes.lastIndexOf(first, bytes.length - needle.length); i >= stop; i = i > 0 ? bytes.lastIndexOf(first, i - 1) : -1) {
    let j = 1;
    while (j < needle.length && bytes[i + j] === needle[j]) j++;
    if (j === needle.length) yield i;
  }
}

/** The first offset of `needle` in `bytes` from `from`, ending before `to`, or -1. */
export function indexOf(bytes: Uint8Array, needle: Uint8Array, from: number, to = bytes.length): number {
  const first = needle[0];
  const last = Math.min(to, bytes.length) - needle.length;
  for (let i = bytes.indexOf(first, from); i >= 0 && i <= last; i = bytes.indexOf(first, i + 1)) {
    let j = 1;
    while (j < needle.length && bytes[i + j] === needle[j]) j++;
    if (j === needle.length) return i;
  }
  return -1;
}

/** Bytes as text, one character per byte; names, numbers and keywords are plain ASCII. */
export function latin1(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes);
}

const OBJ = ascii('obj');
const ENDOBJ = ascii('endobj');

/**
 * Where the indirect object around `at` starts (its "obj" keyword), looking back no further than `reach` bytes;
 * -1 when `at` is not inside one. A literal string holding "obj" puts the start later than it is, never earlier.
 */
function objectStart(bytes: Uint8Array, at: number, reach: number): number {
  for (const i of offsetsFromEnd(bytes.subarray(0, at), OBJ, Math.max(0, at - reach))) {
    // The nearest "obj" before `at` closing an object ("endobj") means `at` lies outside any.
    return i >= 3 && latin1(bytes.subarray(i - 3, i)) === 'end' ? -1 : i;
  }
  return -1;
}

/**
 * The indirect object around `at` as text, looking no further than `reach` bytes either way; null when `at` is not
 * inside one. A literal string holding "obj" or "endobj" makes the text shorter than the object, never longer.
 */
export function objectAround(bytes: Uint8Array, at: number, reach: number): string | null {
  const start = objectStart(bytes, at, reach);
  const end = start < 0 ? -1 : indexOf(bytes, ENDOBJ, at, at + reach);
  return end < 0 ? null : latin1(bytes.subarray(start, end));
}

const OBJ_STM = ascii('/ObjStm');
const STREAM = ascii('stream');
const ENDSTREAM = ascii('endstream');
const CATALOG = ascii('/Catalog');
/** How far an object stream's dictionary may run on either side of its /ObjStm name. */
const DICT_REACH = 4096;
/** How far the catalog's own object may run on either side of its /Catalog name. */
const CATALOG_REACH = 1 << 16;
/** Most bytes inflated while looking for the catalog in object streams, so a huge file costs no more than this. */
const INFLATE_BUDGET = 16 << 20;
/** A /NeedsRendering key with the value true; a keyword ends at white space or a delimiter. */
const SAYS_TRUE = /\/NeedsRendering\s*true(?![^\s()<>[\]{}/%])/;
/** A dictionary typed /Catalog. */
const TYPED_CATALOG = /\/Type\s*\/Catalog(?![^\s()<>[\]{}/%])/;

/**
 * The last catalog written as plain text, with where it sits: a later revision writes its catalog after the earlier
 * ones. Null when every catalog is inside an object stream.
 */
function plainCatalog(bytes: Uint8Array): { at: number; text: string } | null {
  for (const at of offsetsFromEnd(bytes, CATALOG)) {
    if (!TYPED_CATALOG.test(latin1(bytes.subarray(Math.max(0, at - 16), at + CATALOG.length + 1)))) continue;
    const text = objectAround(bytes, at, CATALOG_REACH);
    if (text) return { at, text };
  }
  return null;
}

/** The data of the object stream named at `at`, when it is compressed with Flate alone; null for anything else. */
function objectStreamData(bytes: Uint8Array, at: number): Uint8Array | null {
  const start = objectStart(bytes, at, DICT_REACH);
  const keyword = start < 0 ? -1 : indexOf(bytes, STREAM, at, at + DICT_REACH);
  if (keyword < 0) return null;
  const dict = latin1(bytes.subarray(start, keyword));
  // A predictor (DecodeParms) or a second filter is left alone: object streams almost never have either.
  if (!/\/Filter\s*(?:\/FlateDecode|\[\s*\/FlateDecode\s*\])/.test(dict) || dict.includes('/DecodeParms')) return null;
  let from = keyword + STREAM.length;
  if (bytes[from] === 0x0d) from++;
  if (bytes[from] === 0x0a) from++;
  const length = /\/Length\s+(\d+)(?![\d.])(?!\s+\d+\s+R)/.exec(dict);
  if (length) return bytes.subarray(from, from + Number(length[1]));
  // A length kept in another object: the data runs to "endstream", less the line end before it.
  let to = indexOf(bytes, ENDSTREAM, from);
  if (to < 0) return null;
  if (bytes[to - 1] === 0x0a) to--;
  if (bytes[to - 1] === 0x0d) to--;
  return bytes.subarray(from, to);
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Whether the file's catalog says /NeedsRendering true: a dynamic XFA form, which Adobe Reader draws from its XFA
 * data alone, whatever ordinary fields and page content the file also holds (the pages say "Please wait...").
 * pdf.js reads the key but does not report it. The catalog in force is the last one written: plain text in most
 * files, inside a compressed object stream in some. So only object streams written after the last plain catalog are
 * opened, newest first, up to the first that holds a catalog; a stream that cannot be inflated here (an encrypted
 * file's, or in a browser without DecompressionStream) is passed over, and with no catalog found the answer is no.
 */
export async function needsRendering(bytes: Uint8Array): Promise<boolean> {
  const plain = plainCatalog(bytes);
  if (typeof DecompressionStream === 'function') {
    let budget = INFLATE_BUDGET;
    for (const at of offsetsFromEnd(bytes, OBJ_STM, plain ? plain.at : 0)) {
      const data = objectStreamData(bytes, at);
      if (!data || data.length > budget) continue;
      budget -= data.length;
      let text: string;
      try {
        text = latin1(await inflate(data));
      } catch {
        continue; // Not inflatable here; an earlier stream may hold the catalog.
      }
      if (TYPED_CATALOG.test(text)) return SAYS_TRUE.test(text);
    }
  }
  return plain ? SAYS_TRUE.test(plain.text) : false;
}
