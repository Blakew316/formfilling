/**
 * Checks the partner's entries before anything is applied (owner side) or sent (partner side, so a
 * real partner never trips these). Entries come from outside, through a server, so nothing in them
 * is taken on trust: only blanks that were sent, the kind of value each blank takes, sane text, and
 * real PNGs within size limits. The ink's shape is read from the PNG itself, not from the sender.
 *
 * A malformed payload is refused as a whole. A single bad entry is dropped and counted, so one
 * stray value does not cost the partner's signature, which they cannot send twice.
 */
import type { Entry, SendBlank } from './package';

export const LIMITS = {
  /** Characters in one text answer. */
  text: 500,
  /** Characters in the signer's name. */
  signer: 120,
  /** Bytes of one decoded PNG. */
  image: 1_000_000,
  /** Pixels on either side of one PNG. */
  side: 4000,
};

export class EntriesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EntriesError';
  }
}

export interface ValidEntries {
  signer: string;
  submittedAt: number;
  entries: Entry[];
  /** Why each dropped entry was dropped. */
  dropped: string[];
}

/**
 * Line breaks and other control characters become spaces; runs of space collapse. Direction overrides and
 * isolates (U+202A–202E, U+2066–2069) are removed: the page shows text in the order they force, the PDF
 * draws it as stored, so "$\u202E0001" would read $1000 on screen and $0001 on paper.
 */
export function cleanText(value: string): string {
  return value
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function decodeBase64(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 === 1) return null;
  try {
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const PNG_PREFIX = 'data:image/png;base64,';

/** Width and height from a PNG's header, or null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 33 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  // The first chunk must be IHDR: length 13, type "IHDR", then width and height.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function expected(blank: SendBlank): Entry['type'] {
  if (blank.kind === 'check' || blank.widgetType === 'checkbox') return 'check';
  if (!blank.widget && (blank.kind === 'signature' || blank.kind === 'initials')) return 'image';
  return 'text';
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `sentAt` and `now` bound every time the partner reports. */
export function validateEntries(raw: unknown, blanks: SendBlank[], opts: { sentAt: number; now: number }): ValidEntries {
  if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.entries)) throw new EntriesError('Not a set of entries');
  // One entry per blank is all a real partner sends; far more is not a slip.
  if (raw.entries.length > blanks.length * 4 + 4) throw new EntriesError('Too many entries');
  const clampTime = (t: unknown) => (typeof t === 'number' && Number.isFinite(t) && t >= opts.sentAt && t <= opts.now ? Math.round(t) : opts.now);
  const signer = typeof raw.signer === 'string' ? cleanText(raw.signer).slice(0, LIMITS.signer) : '';
  const byId = new Map(blanks.map((b) => [b.id, b]));
  const seen = new Set<string>();
  const entries: Entry[] = [];
  const dropped: string[] = [];

  for (const e of raw.entries) {
    if (!isRecord(e) || typeof e.blank !== 'string') {
      dropped.push('not an entry');
      continue;
    }
    const blank = byId.get(e.blank);
    if (!blank) {
      dropped.push(`unknown blank ${e.blank.slice(0, 40)}`);
      continue;
    }
    if (seen.has(blank.id)) {
      dropped.push(`second value for ${blank.id}`);
      continue;
    }
    if (e.type !== expected(blank)) {
      dropped.push(`wrong kind of value for ${blank.id}`);
      continue;
    }
    const color = e.color === 'blue' ? ({ color: 'blue' } as const) : {};
    if (e.type === 'check') {
      entries.push({ blank: blank.id, type: 'check', ...color });
    } else if (e.type === 'text') {
      const text = typeof e.text === 'string' ? cleanText(e.text) : '';
      if (!text || text.length > LIMITS.text) {
        dropped.push(`text for ${blank.id} is empty or too long`);
        continue;
      }
      entries.push({ blank: blank.id, type: 'text', text, ...color });
    } else {
      const role = blank.kind as 'signature' | 'initials';
      const png = typeof e.png === 'string' && e.png.startsWith(PNG_PREFIX) ? decodeBase64(e.png.slice(PNG_PREFIX.length)) : null;
      const size = png && png.length <= LIMITS.image ? pngSize(png) : null;
      if (e.role !== role || !size || !size.width || !size.height || size.width > LIMITS.side || size.height > LIMITS.side) {
        dropped.push(`ink for ${blank.id} is not a usable PNG`);
        continue;
      }
      entries.push({ blank: blank.id, type: 'image', role, png: e.png as string, aspect: size.width / size.height, at: clampTime(e.at) });
    }
    seen.add(blank.id);
  }
  return { signer, submittedAt: clampTime(raw.submittedAt), entries, dropped };
}
