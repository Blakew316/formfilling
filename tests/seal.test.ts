/**
 * Whether a PDF is digitally signed (src/pdf/seal.ts). A signature or a certification is a seal; Adobe usage
 * rights (/Perms /UR3, on every IRS form) are not, though both are byte-range signatures, so a blank W-9 must
 * not read as signed.
 */
import { describe, expect, it } from 'vitest';
import { emptyAfter, hasSignatureSeal, onlyUsageRights, readSeal } from '../src/pdf/seal';
import { buildSealed as build } from './fixtures/sealedPdf';

describe('digital seals', () => {
  it('takes Adobe usage rights for what they are: not a signature', async () => {
    const bytes = await build({ usageRights: true, text: [{ name: 'Name' }] });
    // The raw scan alone cannot tell: usage rights are a byte-range signature too.
    expect(hasSignatureSeal(bytes)).toBe(true);
    expect(await readSeal(bytes)).toMatchObject({ sealed: false, usageRights: true });
  });

  it('decides a file holding usage rights alone from its bytes, without reading its catalog', async () => {
    expect(onlyUsageRights(await build({ usageRights: true, text: [{ name: 'Name' }] }))).toBe(true);
    // Encrypted, names still read as they are: only strings and streams are encrypted.
    expect(onlyUsageRights(await build({ usageRights: true, password: '' }))).toBe(true);
    // Any other signature dictionary, or usage rights whose transform is not in sight, is left to the catalog.
    expect(onlyUsageRights(await build({ usageRights: true, signatures: ['signed'] }))).toBe(false);
    expect(onlyUsageRights(await build({ certified: true }))).toBe(false);
    expect(onlyUsageRights(await build({ usageRights: 'bare' }))).toBe(false);
    expect(await readSeal(await build({ usageRights: 'bare' }))).toMatchObject({ sealed: false, usageRights: true });
    expect(onlyUsageRights(new TextEncoder().encode('%PDF-1.7\ntrailer << /ByteRange [0 1 2 3] /TransformMethod /UR3 >>\n%%EOF'))).toBe(false);
    expect(onlyUsageRights(await build({ text: [{ name: 'Name' }] }))).toBe(false);
  });

  it('calls a file signed when a signature field holds a signature, whichever field it is', async () => {
    expect((await readSeal(await build({ usageRights: true, signatures: ['empty'] }))).sealed).toBe(false);
    // The second field signed later, as an incremental signature is.
    expect(await readSeal(await build({ usageRights: true, signatures: ['empty', 'signed'] }))).toMatchObject({ sealed: true, usageRights: true });
    expect((await readSeal(await build({ signatures: ['signed'] }))).sealed).toBe(true);
  });

  it('follows a signature field’s type and name down from its parent', async () => {
    expect((await readSeal(await build({ nested: true }))).sealed).toBe(true);
  });

  it('calls a certified document sealed', async () => {
    expect(await readSeal(await build({ certified: true }))).toMatchObject({ sealed: true, usageRights: false });
  });

  it('reads an encrypted file with its password, and without it', async () => {
    const signed = await build({ signatures: ['signed'], password: 'open sesame' });
    expect((await readSeal(signed, 'open sesame')).sealed).toBe(true);
    expect((await readSeal(signed)).sealed).toBe(true);
    const rights = await build({ usageRights: true, password: '' });
    expect(await readSeal(rights, '')).toMatchObject({ sealed: false, usageRights: true });
    expect((await readSeal(rights)).sealed).toBe(false);
  });

  it('falls back to the raw scan when the catalog cannot be read', async () => {
    const bytes = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Sig /ByteRange [0 10 20 30] >> endobj\n%%EOF');
    expect(await readSeal(bytes)).toEqual({ sealed: true, usageRights: false });
  });

  it('reads nothing more for a file with no signature dictionary', async () => {
    expect(await readSeal(await build({ text: [{ name: 'Name' }] }))).toEqual({ sealed: false, usageRights: false });
  });

  it('lists a signed file’s editable fields still empty, so its tile does not say Signed', async () => {
    const seal = await readSeal(await build({ signatures: ['signed'], text: [{ name: 'Name' }, { name: 'City', value: 'Austin' }, { name: 'Ref', readOnly: true }, { name: 'Note', value: '  ' }] }));
    expect(seal.emptyFields).toEqual(['Name', 'Note']);
    expect(emptyAfter(seal, {})).toBe(2);
    expect(emptyAfter(seal, { Name: 'Avery Stone', Note: 'ok' })).toBe(0);
    // An unsigned file is never called signed, so its fields are not counted here.
    expect(emptyAfter(await readSeal(await build({ usageRights: true, text: [{ name: 'Name' }] })), {})).toBeUndefined();
  });
});
