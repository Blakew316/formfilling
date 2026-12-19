/**
 * Copies made on this device: the fingerprint of each filled document (for a copy without a signing
 * record, the whole file), the original it came from, and which saved document it was. Verify (src/engine/verify.ts) compares a
 * copy against this list, which is the check a rebuilt record cannot pass.
 *
 * Kept in this browser's storage, newest first and capped, so it never grows without bound.
 */
export interface IssuedCopy {
  /** SHA-256 of the filled document: the bytes the record's range covers. */
  filled: string;
  /** SHA-256 of the original file. */
  original: string;
  /** Library id of the document it was made from, when known. */
  id?: string;
  name: string;
  /** When it was made, ms since epoch. */
  at: number;
}

const KEY = 'suitup.issued';
const LIMIT = 500;

function isCopy(v: unknown): v is IssuedCopy {
  const c = v as IssuedCopy | null;
  return !!c && typeof c.filled === 'string' && typeof c.original === 'string' && typeof c.name === 'string' && typeof c.at === 'number';
}

export function loadIssued(): IssuedCopy[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter(isCopy) : [];
  } catch {
    return [];
  }
}

/** Notes a copy. Storage trouble only means a later check cannot match it. */
export function noteIssued(copy: IssuedCopy): void {
  try {
    const list = [copy, ...loadIssued().filter((c) => c.filled !== copy.filled)].slice(0, LIMIT);
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Not noted.
  }
}
