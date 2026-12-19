/**
 * PDF bytes between the page and the app, web side (src/native/bridge.ts). The app serves and accepts them at
 * /blob/<token> on its local server; only the token crosses the message bridge. Checked here: messages never
 * carry the bytes, uploads wait for the app's token and fail cleanly, downloads refuse malformed tokens, and a
 * normal browser does nothing at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchBlob, isNative, MAX_BLOB, nativePrint, nativeShare, postBytes, run } from '../src/native/bridge';

type Host = { window?: unknown };
type Message = Record<string, unknown>;

const TOKEN = '0123456789abcdef0123456789abcdef';
const pdf = new TextEncoder().encode('%PDF-1.7\n%%EOF');

/** Stands in for WKWebView's "suitup" handler. Messages are copied through JSON, as WebKit serialises them. */
function hostApp(): Message[] {
  const sent: Message[] = [];
  const handler = { postMessage: (message: unknown) => sent.push(JSON.parse(JSON.stringify(message)) as Message) };
  (globalThis as Host).window = { webkit: { messageHandlers: { suitup: handler } } };
  return sent;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  delete (globalThis as Host).window;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Lets pending promise callbacks run. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('uploads (page → app)', () => {
  it('sends the message without the bytes, then posts them to the token the app hands out', async () => {
    const sent = hostApp();
    const done = postBytes('share', { name: 'Reseller-signed.pdf' }, pdf);
    expect(sent).toHaveLength(1);
    const message = sent[0];
    expect(message.type).toBe('share');
    expect(message.name).toBe('Reseller-signed.pdf');
    expect(message.upload).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(message)).not.toContain('PDF');
    expect(fetchMock).not.toHaveBeenCalled();

    await run('blobToken', [message.upload as string, TOKEN]);
    await expect(done).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`/blob/${TOKEN}`);
    expect(init.method).toBe('POST');
    expect(init.body).toBe(pdf);
  });

  it('each upload gets its own id, and a token only answers its own', async () => {
    const sent = hostApp();
    const first = postBytes('syncPdf', { sha: 'a'.repeat(64) }, pdf);
    const second = postBytes('syncPdf', { sha: 'b'.repeat(64) }, pdf);
    expect(sent[0].upload).not.toBe(sent[1].upload);
    await run('blobToken', [sent[1].upload as string, TOKEN]);
    await expect(second).resolves.toBeUndefined();
    let settled = false;
    void first.then(() => (settled = true));
    await tick();
    expect(settled).toBe(false);
    await run('blobToken', [sent[0].upload as string, TOKEN.replace('0', 'f')]);
    await expect(first).resolves.toBeUndefined();
  });

  it('rejects when the app refuses, the server says no, or the connection fails', async () => {
    const sent = hostApp();
    const refused = postBytes('print', {}, pdf);
    await run('blobToken', [sent[0].upload as string, '']);
    await expect(refused).rejects.toThrow('refused');
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const missing = postBytes('print', {}, pdf);
    await run('blobToken', [sent[1].upload as string, TOKEN]);
    await expect(missing).rejects.toThrow('404');

    fetchMock.mockRejectedValueOnce(new TypeError('Load failed'));
    const broken = postBytes('print', {}, pdf);
    await run('blobToken', [sent[2].upload as string, TOKEN]);
    await expect(broken).rejects.toThrow('Load failed');
  });

  it('gives up when the app never answers, and ignores a token that comes too late', async () => {
    vi.useFakeTimers();
    const sent = hostApp();
    const late = postBytes('share', { name: 'x.pdf' }, pdf);
    const failed = expect(late).rejects.toThrow('did not answer');
    await vi.advanceTimersByTimeAsync(30_000);
    await failed;
    await run('blobToken', [sent[0].upload as string, TOKEN]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores tokens for uploads it never asked for', async () => {
    hostApp();
    await run('blobToken', ['0000000000000000', TOKEN]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a file over the cap before sending anything', async () => {
    const sent = hostApp();
    const huge = { byteLength: MAX_BLOB + 1 } as Uint8Array;
    await expect(postBytes('share', { name: 'huge.pdf' }, huge)).rejects.toThrow('200 MB');
    expect(sent).toEqual([]);
  });

  it('share and print go the same way, and a failed upload shows a toast instead of throwing', async () => {
    const sent = hostApp();
    nativeShare(pdf, 'Rental-signed.pdf');
    nativePrint(pdf);
    expect(sent.map((m) => [m.type, m.name, typeof m.upload, 'base64' in m])).toEqual([
      ['share', 'Rental-signed.pdf', 'string', false],
      ['print', undefined, 'string', false],
    ]);
    await run('blobToken', [sent[0].upload as string, '']);
    await tick();
    expect(sent[2]).toEqual({ type: 'toast', text: 'Share failed.' });
  });
});

describe('downloads (app → page)', () => {
  it('fetches the bytes the token stands for', async () => {
    fetchMock.mockResolvedValueOnce(new Response(pdf, { status: 200 }));
    const bytes = await fetchBlob(TOKEN);
    expect(fetchMock).toHaveBeenCalledWith(`/blob/${TOKEN}`);
    expect(bytes).toEqual(pdf);
  });

  it('refuses malformed tokens without asking the server', async () => {
    for (const token of ['', 'abc', TOKEN.toUpperCase(), `${TOKEN}0`, '../index.html', `${TOKEN.slice(0, 31)}/`]) {
      await expect(fetchBlob(token)).rejects.toThrow('Bad file token');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails cleanly when the token was used, expired or unknown', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Not found', { status: 404 }));
    await expect(fetchBlob(TOKEN)).rejects.toThrow('404');
  });
});

describe('in a normal browser', () => {
  it('does nothing and never throws', async () => {
    expect(isNative()).toBe(false);
    await expect(postBytes('share', { name: 'x.pdf' }, pdf)).resolves.toBeUndefined();
    expect(() => nativeShare(pdf, 'x.pdf')).not.toThrow();
    expect(() => nativePrint(pdf)).not.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
