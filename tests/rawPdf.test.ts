/**
 * Facts read from a PDF's bytes without a parser (src/pdf/rawPdf.ts): where keys sit, the object around a key, and
 * whether the catalog says /NeedsRendering true, in plain text or inside a compressed object stream.
 */
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ascii, indexOf, needsRendering, objectAround, offsetsFromEnd } from '../src/pdf/rawPdf';

const enc = (text: string) => new TextEncoder().encode(text);
const join = (...parts: (string | Uint8Array)[]) => {
  const bytes = parts.map((p) => (typeof p === 'string' ? enc(p) : p));
  const out = new Uint8Array(bytes.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of bytes) {
    out.set(b, at);
    at += b.length;
  }
  return out;
};

/** An object stream holding `body`, compressed, with its length written directly or kept in another object. */
function objectStream(body: string, opts: { length?: 'direct' | 'indirect'; parms?: boolean } = {}): Uint8Array {
  const data = deflateSync(enc(body));
  const length = opts.length === 'indirect' ? '9 0 R' : String(data.length);
  return join(`5 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode${opts.parms ? ' /DecodeParms << /Predictor 12 >>' : ''} /Length ${length} >>\nstream\n`, data, '\nendstream\nendobj\n');
}

describe('reading PDF bytes', () => {
  it('finds a key from the end, and from a point on', () => {
    const bytes = enc('/ByteRange x /ByteRange y /Byte');
    expect([...offsetsFromEnd(bytes, ascii('/ByteRange'))]).toEqual([13, 0]);
    expect([...offsetsFromEnd(bytes, ascii('/ByteRange'), 1)]).toEqual([13]);
    expect(indexOf(bytes, ascii('/ByteRange'), 1)).toBe(13);
    expect(indexOf(bytes, ascii('/ByteRange'), 1, 20)).toBe(-1);
  });

  it('reads the object around a key, and nothing outside one', () => {
    const bytes = enc('1 0 obj << /A 1 >> endobj\n2 0 obj << /ByteRange [0 1 2 3] /B 2 >> endobj\ntrailer << /ByteRange [] >>');
    const inside = indexOf(bytes, ascii('/ByteRange'), 0);
    expect(objectAround(bytes, inside, 1000)).toBe('obj << /ByteRange [0 1 2 3] /B 2 >> ');
    expect(objectAround(bytes, indexOf(bytes, ascii('/ByteRange'), inside + 1), 1000)).toBeNull();
    // Too far to look: no answer rather than a guess.
    expect(objectAround(bytes, inside, 4)).toBeNull();
  });

  it('reads /NeedsRendering in a plain catalog', async () => {
    expect(await needsRendering(enc('1 0 obj << /Type /Catalog /NeedsRendering true >> endobj'))).toBe(true);
    expect(await needsRendering(enc('1 0 obj << /Type /Catalog /NeedsRendering false >> endobj'))).toBe(false);
    expect(await needsRendering(enc('1 0 obj << /Type /Catalog /NeedsRendering trueish >> endobj'))).toBe(false);
    expect(await needsRendering(enc('1 0 obj << /Type /Catalog >> endobj'))).toBe(false);
  });

  it('reads /NeedsRendering in a catalog packed into a compressed object stream', async () => {
    const catalog = '1 0 << /Type /Catalog /Pages 2 0 R /NeedsRendering true >>';
    expect(await needsRendering(join('%PDF-1.7\n', objectStream(catalog)))).toBe(true);
    expect(await needsRendering(join('%PDF-1.7\n', objectStream(catalog, { length: 'indirect' }), '9 0 obj 60 endobj\n'))).toBe(true);
    expect(await needsRendering(join('%PDF-1.7\n', objectStream('1 0 << /Type /Catalog /Pages 2 0 R >>')))).toBe(false);
    // A stream this does not inflate (a predictor) is passed over, as is one that is not Flate data at all.
    expect(await needsRendering(join('%PDF-1.7\n', objectStream(catalog, { parms: true })))).toBe(false);
    const broken = join('5 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /Length 8 >>\nstream\n', 'notflate', '\nendstream\nendobj\n');
    // Streams are read last first, so the broken one is met before the catalog's.
    expect(await needsRendering(join('%PDF-1.7\n', objectStream(catalog), broken))).toBe(true);
  });

  it('follows the catalog written last, as a later revision of the file replaces it', async () => {
    const plain = (key: string) => `1 0 obj\n<< /Type/Catalog /Pages 2 0 R ${key}>>\nendobj\n`;
    const packed = (key: string) => objectStream(`1 0 << /Type /Catalog /Pages 2 0 R ${key}>>`);
    // Two plain catalogs: the later one counts, whichever way it says.
    expect(await needsRendering(enc(plain('/NeedsRendering true ') + plain('')))).toBe(false);
    expect(await needsRendering(enc(plain('') + plain('/NeedsRendering true ')))).toBe(true);
    // A packed catalog written after the plain one replaces it, and the other way round.
    expect(await needsRendering(join(plain('/NeedsRendering true '), packed('')))).toBe(false);
    expect(await needsRendering(join(plain(''), packed('/NeedsRendering true ')))).toBe(true);
    expect(await needsRendering(join(packed('/NeedsRendering true '), plain('')))).toBe(false);
    // A later object stream without a catalog leaves the plain one in force.
    expect(await needsRendering(join(plain('/NeedsRendering true '), objectStream('3 0 << /Type /Font >>')))).toBe(true);
  });
});
