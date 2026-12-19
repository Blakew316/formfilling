/**
 * The signing relay (netlify/lib/signServer.ts) run against an in-memory store: creating a link,
 * uploading and sealing the package in parts, the partner's one-time submit, the owner's poll, fetch
 * and revoke, expiry on read and in the daily purge, size caps, owner tokens and CORS.
 */
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_ORIGINS,
  CREATES_PER_HOUR,
  FETCHED_TTL,
  MAX_ENTRIES,
  MAX_PACKAGE,
  PART,
  TTL,
  handleSign,
  memoryStore,
  purgeExpired,
  type SignStore,
} from '../netlify/lib/signServer';
import { sha256Hex } from '../src/engine/hash';

const SITE = 'https://formfill-hxd0.netlify.app';

interface Call {
  body?: Uint8Array | object;
  token?: string;
  origin?: string;
  headers?: Record<string, string>;
}

function relay(start = Date.UTC(2026, 11, 1)) {
  const store = memoryStore();
  const clock = { now: start };
  /** Stored keys for links, leaving out the per-address creation counters. */
  const linkKeys = () => store.keys().filter((k) => !k.startsWith('r/'));
  const call = (method: string, path: string, opts: Call = {}) => {
    const headers = new Headers(opts.headers);
    if (opts.token) headers.set('Authorization', `Bearer ${opts.token}`);
    if (opts.origin) headers.set('Origin', opts.origin);
    let body: BodyInit | undefined;
    if (opts.body instanceof Uint8Array) body = opts.body as BodyInit;
    else if (opts.body) {
      body = JSON.stringify(opts.body);
      headers.set('Content-Type', 'application/json');
    }
    return handleSign(new Request(`${SITE}${path}`, { method, headers, body }), { store, now: clock.now, ip: '203.0.113.7' });
  };
  return { store, clock, call, linkKeys };
}

const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);

/** Byte-for-byte equality. toEqual walks a typed array one element at a time: seconds for a package of several MB. */
function expectBytes(actual: Uint8Array, expected: Uint8Array) {
  expect(actual.length).toBe(expected.length);
  // The first differing byte, looked for only when there is one.
  expect(Buffer.compare(actual, expected) === 0 ? -1 : actual.findIndex((b, i) => b !== expected[i])).toBe(-1);
}

/** Creates a link and uploads + seals `data` as its package. */
async function sent(r: ReturnType<typeof relay>, data: Uint8Array) {
  const res = await r.call('POST', '/api/sign', { body: { size: data.length } });
  expect(res.status).toBe(201);
  const link = (await res.json()) as { id: string; owner: string; expires: number; part: number };
  for (let n = 0; n * link.part < data.length; n++) {
    const put = await r.call('PUT', `/api/sign/${link.id}/package/${n}`, { token: link.owner, body: data.subarray(n * link.part, (n + 1) * link.part) });
    expect(put.status).toBe(204);
  }
  const seal = await r.call('POST', `/api/sign/${link.id}/package`, { token: link.owner, body: { sha256: await sha256Hex(data) } });
  expect(seal.status).toBe(204);
  return link;
}

async function download(r: ReturnType<typeof relay>, id: string, token?: string, what: 'package' | 'entries' = 'package') {
  const info = (await (await r.call('GET', what === 'package' ? `/api/sign/${id}` : `/api/sign/${id}/status`, { token })).json()) as {
    parts?: number;
    entries?: { parts: number };
  };
  const parts = what === 'package' ? info.parts! : info.entries!.parts;
  const chunks: Uint8Array[] = [];
  for (let n = 0; n < parts; n++) {
    const res = await r.call('GET', `/api/sign/${id}/${what}/${n}`, { token });
    expect(res.status).toBe(200);
    chunks.push(new Uint8Array(await res.arrayBuffer()));
  }
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of chunks) (out.set(c, at), (at += c.length));
  return out;
}

async function submit(r: ReturnType<typeof relay>, id: string, data: Uint8Array) {
  for (let n = 0; n * PART < data.length; n++) {
    const put = await r.call('PUT', `/api/sign/${id}/entries/${n}`, { body: data.subarray(n * PART, (n + 1) * PART) });
    if (put.status !== 204) return put;
  }
  return r.call('POST', `/api/sign/${id}/entries`, { body: { size: data.length, parts: Math.ceil(data.length / PART), sha256: await sha256Hex(data) } });
}

/** Every stored value, as text, to check what the server keeps. */
async function everything(store: SignStore & { keys(): string[] }) {
  const out: string[] = [];
  for (const key of store.keys()) out.push(key, JSON.stringify((await store.getJSON(key).catch(() => null)) ?? ''));
  return out.join('\n');
}

describe('signing relay', () => {
  it('creates a link with 128-bit ids and keeps only a hash of the owner token', async () => {
    const r = relay();
    const link = await sent(r, bytes(1000));
    expect(link.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(link.owner).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(link.id).not.toBe(link.owner);
    expect(link.expires).toBe(r.clock.now + TTL);
    const stored = await everything(r.store);
    expect(stored).not.toContain(link.owner);
    expect(stored).toContain(await sha256Hex(new TextEncoder().encode(link.owner)));
  });

  it('moves a package larger than one request in parts and gives the partner the same bytes', async () => {
    const r = relay();
    const data = bytes(PART * 2 + 12345, 7);
    const link = await sent(r, data);
    const info = await (await r.call('GET', `/api/sign/${link.id}`)).json();
    expect(info).toEqual({ size: data.length, parts: 3, expires: link.expires });
    expectBytes(await download(r, link.id), data);
  });

  it('hides a link from the partner until its upload is sealed, and refuses a seal that does not match', async () => {
    const r = relay();
    const data = bytes(5000);
    const res = await r.call('POST', '/api/sign', { body: { size: data.length } });
    const link = (await res.json()) as { id: string; owner: string };
    expect((await r.call('GET', `/api/sign/${link.id}`)).status).toBe(404);
    await r.call('PUT', `/api/sign/${link.id}/package/0`, { token: link.owner, body: data });
    expect((await r.call('GET', `/api/sign/${link.id}/package/0`)).status).toBe(404);
    const wrong = await r.call('POST', `/api/sign/${link.id}/package`, { token: link.owner, body: { sha256: await sha256Hex(bytes(5000, 2)) } });
    expect(wrong.status).toBe(400);
    expect((await r.call('GET', `/api/sign/${link.id}`)).status).toBe(404);
  });

  it('refuses a part of the wrong length', async () => {
    const r = relay();
    const link = (await (await r.call('POST', '/api/sign', { body: { size: 100 } })).json()) as { id: string; owner: string };
    expect((await r.call('PUT', `/api/sign/${link.id}/package/0`, { token: link.owner, body: bytes(99) })).status).toBe(400);
    expect((await r.call('PUT', `/api/sign/${link.id}/package/1`, { token: link.owner, body: bytes(100) })).status).toBe(400);
  });

  it('takes one submission per link and then deletes the package', async () => {
    const r = relay();
    const link = await sent(r, bytes(4000));
    const entries = bytes(2000, 9);
    expect((await submit(r, link.id, entries)).status).toBe(204);
    expect(r.store.keys().filter((k) => k.startsWith('p/'))).toEqual([]);
    const again = await submit(r, link.id, bytes(2000, 3));
    expect(again.status).toBe(409);
    const partner = await r.call('GET', `/api/sign/${link.id}`);
    expect(partner.status).toBe(410);
    expect(await partner.json()).toEqual({ error: 'signed' });
    expect((await r.call('GET', `/api/sign/${link.id}/package/0`)).status).toBe(410);
    // The first entries are the ones kept.
    expectBytes(await download(r, link.id, link.owner, 'entries'), entries);
  });

  it('stores one submission when two commits arrive together', async () => {
    const r = relay();
    const link = await sent(r, bytes(4000));
    const data = bytes(1000, 5);
    await r.call('PUT', `/api/sign/${link.id}/entries/0`, { body: data });
    const commit = async (d: Uint8Array) => r.call('POST', `/api/sign/${link.id}/entries`, { body: { size: d.length, parts: 1, sha256: await sha256Hex(d) } });
    // Copies of one submission both succeed (a browser retry); a commit naming other bytes is refused.
    expect((await Promise.all([commit(data), commit(data), commit(bytes(1000, 6))])).map((res) => res.status)).toEqual([204, 204, 400]);
    expect(r.store.keys().filter((k) => k.startsWith(`l/${link.id}`))).toHaveLength(1);
    expectBytes(await download(r, link.id, link.owner, 'entries'), data);
  });

  it('answers the same submission sent again as done, so a retry after a lost answer is not "already signed"', async () => {
    const r = relay();
    const link = await sent(r, bytes(4000));
    const data = bytes(PART + 500, 8);
    expect((await submit(r, link.id, data)).status).toBe(204);
    // The browser or the partner sends it again: the parts are refused, the commit of the same bytes succeeds.
    expect((await r.call('PUT', `/api/sign/${link.id}/entries/0`, { body: data.subarray(0, PART) })).status).toBe(409);
    const again = { size: data.length, parts: 2, sha256: await sha256Hex(data) };
    expect((await r.call('POST', `/api/sign/${link.id}/entries`, { body: again })).status).toBe(204);
    // Anything else is a second submission.
    expect((await r.call('POST', `/api/sign/${link.id}/entries`, { body: { ...again, sha256: 'a'.repeat(64) } })).status).toBe(409);
    expect((await r.call('POST', `/api/sign/${link.id}/entries`, { body: { ...again, size: data.length - 1 } })).status).toBe(409);
    // The owner's status names the size and parts only.
    expect(await (await r.call('GET', `/api/sign/${link.id}/status`, { token: link.owner })).json()).toMatchObject({ state: 'signed', entries: { size: PART + 500, parts: 2 } });
    expect(Object.keys(((await (await r.call('GET', `/api/sign/${link.id}/status`, { token: link.owner })).json()) as { entries: object }).entries)).toEqual(['size', 'parts']);
  });

  it('reports waiting, then signed, to the owner, and shortens the life of fetched entries', async () => {
    const r = relay();
    const link = await sent(r, bytes(3000));
    const waiting = await r.call('GET', `/api/sign/${link.id}/status`, { token: link.owner });
    expect(await waiting.json()).toEqual({ state: 'waiting', expires: link.expires });
    expect((await r.call('GET', `/api/sign/${link.id}/entries/0`, { token: link.owner })).status).toBe(409);
    await submit(r, link.id, bytes(PART + 10, 4));
    const signed = (await (await r.call('GET', `/api/sign/${link.id}/status`, { token: link.owner })).json()) as { state: string; entries: unknown };
    expect(signed).toEqual({ state: 'signed', expires: link.expires, entries: { size: PART + 10, parts: 2 } });
    r.clock.now += 1000;
    expectBytes(await download(r, link.id, link.owner, 'entries'), bytes(PART + 10, 4));
    const after = (await (await r.call('GET', `/api/sign/${link.id}/status`, { token: link.owner })).json()) as { expires: number };
    expect(after.expires).toBe(r.clock.now + FETCHED_TTL);
    r.clock.now += FETCHED_TTL;
    expect((await r.call('GET', `/api/sign/${link.id}/status`, { token: link.owner })).status).toBe(410);
    expect(r.linkKeys()).toEqual([]);
  });

  it('requires the owner token for status, entries, uploads and revoking', async () => {
    const r = relay();
    const link = await sent(r, bytes(3000));
    const other = (await sent(r, bytes(10))).owner;
    expect((await r.call('GET', `/api/sign/${link.id}/status`)).status).toBe(401);
    expect((await r.call('GET', `/api/sign/${link.id}/status`, { token: other })).status).toBe(403);
    expect((await r.call('GET', `/api/sign/${link.id}/status`, { token: 'short' })).status).toBe(403);
    expect((await r.call('GET', `/api/sign/${link.id}/entries/0`, { token: other })).status).toBe(403);
    expect((await r.call('PUT', `/api/sign/${link.id}/package/0`, { token: other, body: bytes(3000) })).status).toBe(403);
    expect((await r.call('DELETE', `/api/sign/${link.id}`)).status).toBe(401);
    expect((await r.call('DELETE', `/api/sign/${link.id}`, { token: other })).status).toBe(403);
    expect((await r.call('GET', `/api/sign/${link.id}`)).status).toBe(200);
  });

  it('revokes a link: the partner finds nothing and nothing is left stored', async () => {
    const r = relay();
    const link = await sent(r, bytes(PART + 1));
    expect((await r.call('DELETE', `/api/sign/${link.id}`, { token: link.owner })).status).toBe(204);
    expect((await r.call('GET', `/api/sign/${link.id}`)).status).toBe(404);
    expect((await submit(r, link.id, bytes(10))).status).toBe(404);
    expect(r.store.keys().filter((k) => k.includes(link.id))).toEqual([]);
  });

  it('expires links after 14 days on any read, deleting them when touched', async () => {
    const r = relay();
    const link = await sent(r, bytes(3000));
    r.clock.now += TTL - 1;
    expect((await r.call('GET', `/api/sign/${link.id}`)).status).toBe(200);
    r.clock.now += 1;
    const res = await r.call('GET', `/api/sign/${link.id}`);
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ error: 'expired' });
    expect(r.linkKeys()).toEqual([]);
    expect((await r.call('GET', `/api/sign/${link.id}`)).status).toBe(404);
  });

  it('purges expired links, stray parts and old counters daily, and keeps live links', async () => {
    const r = relay();
    const old = await sent(r, bytes(100));
    r.clock.now += TTL / 2;
    const live = await sent(r, bytes(100, 3));
    await r.store.setBytes('p/AAAAAAAAAAAAAAAAAAAAAA/0', bytes(5));
    r.clock.now += TTL / 2 + 1;
    const result = await purgeExpired(r.store, r.clock.now);
    expect(result).toEqual({ links: 1, strays: 1 });
    expect(r.store.keys().some((k) => k.includes(old.id))).toBe(false);
    expect(r.store.keys().filter((k) => k.startsWith('r/'))).toEqual([]);
    expect(await download(r, live.id)).toEqual(bytes(100, 3));
  });

  it('keeps the parts of a link created while the purge is running', async () => {
    const r = relay();
    // The purge lists the links, and only then a new link is created and uploaded before it lists the parts.
    const real = r.store.list.bind(r.store);
    let late: { id: string } | null = null;
    r.store.list = async (prefix: string) => {
      if (prefix === 'p/' && !late) late = await sent(r, bytes(100, 7));
      return real(prefix);
    };
    await purgeExpired(r.store, r.clock.now);
    r.store.list = real;
    expect(late).not.toBeNull();
    expect(await download(r, late!.id)).toEqual(bytes(100, 7));
  });

  it('caps sizes: 25 MB per package, 5 MB of entries, one part per request, checked before reading', async () => {
    const r = relay();
    expect((await r.call('POST', '/api/sign', { body: { size: MAX_PACKAGE + 1 } })).status).toBe(413);
    expect((await r.call('POST', '/api/sign', { body: { size: 0 } })).status).toBe(400);
    const link = (await (await r.call('POST', '/api/sign', { body: { size: MAX_PACKAGE } })).json()) as { id: string; owner: string };
    // Announced too large: refused without reading the body.
    const announced = await r.call('PUT', `/api/sign/${link.id}/package/0`, { token: link.owner, body: bytes(10), headers: { 'Content-Length': String(PART + 1) } });
    expect(announced.status).toBe(413);
    // Not announced, but too large once read.
    const streamed = await r.call('PUT', `/api/sign/${link.id}/package/0`, { token: link.owner, body: bytes(PART + 1) });
    expect(streamed.status).toBe(413);
    const open = await sent(r, bytes(100));
    const big = await r.call('POST', `/api/sign/${open.id}/entries`, { body: { size: MAX_ENTRIES + 1, parts: 2, sha256: '0'.repeat(64) } });
    expect(big.status).toBe(413);
    expect((await r.call('PUT', `/api/sign/${open.id}/entries/2`, { body: bytes(10) })).status).toBe(400);
    const json = await r.call('POST', '/api/sign', { body: { size: 10, pad: 'x'.repeat(2000) } });
    expect(json.status).toBe(413);
  });

  it('limits new links per caller address per hour', async () => {
    const r = relay();
    for (let i = 0; i < CREATES_PER_HOUR; i++) expect((await r.call('POST', '/api/sign', { body: { size: 10 } })).status).toBe(201);
    expect((await r.call('POST', '/api/sign', { body: { size: 10 } })).status).toBe(429);
    r.clock.now += 60 * 60 * 1000;
    expect((await r.call('POST', '/api/sign', { body: { size: 10 } })).status).toBe(201);
  });

  it('answers CORS only for the site and the native app', async () => {
    const r = relay();
    for (const origin of ALLOWED_ORIGINS) {
      const pre = await r.call('OPTIONS', '/api/sign', { origin });
      expect(pre.status).toBe(204);
      expect(pre.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(pre.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
      expect(pre.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
      const res = await r.call('POST', '/api/sign', { origin, body: { size: 10 } });
      expect(res.status).toBe(201);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    }
    const evil = 'https://example.com';
    const pre = await r.call('OPTIONS', '/api/sign', { origin: evil });
    expect(pre.status).toBe(403);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect((await r.call('POST', '/api/sign', { origin: evil, body: { size: 10 } })).status).toBe(403);
    expect((await r.call('POST', '/api/sign', { origin: 'http://localhost:5173', body: { size: 10 } })).status).toBe(403);
  });

  it('stores only the link record and the sealed parts, and answers with no-store', async () => {
    const r = relay();
    const link = await sent(r, bytes(64));
    const res = await r.call('GET', `/api/sign/${link.id}`);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(r.linkKeys()).toEqual([`m/${link.id}`, `p/${link.id}/0`]);
  });
});
