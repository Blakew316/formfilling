/**
 * Bridge messages to and from the native app.
 * - "progress": while a scanned PDF is read, the app (which covers the page with its own screens) shows the
 *   same text the web start screen shows, and clears it when the open ends.
 * - "shortcuts" and fillTemplate: the lists Siri and Shortcuts offer, and starting a new copy from a template.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { initNative, isNative, NATIVE_METHODS, nativeProgress, post } from '../src/native/bridge';
import { shortcutLists, templateActions, templateKey, templateList, templateSource } from '../src/native/shortcuts';
import { librarySummary, typingIn } from '../src/native/useNative';
import type { SavedDocMeta } from '../src/state/library';
import type { FillAgainMode } from '../src/ui/Landing';

type Host = { window?: unknown };

/** Stands in for WKWebView's "suitup" handler. Messages are copied through JSON, as WebKit serialises them. */
function hostApp(postMessage?: (message: unknown) => void): unknown[] {
  const sent: unknown[] = [];
  const handler = { postMessage: postMessage ?? ((message: unknown) => sent.push(JSON.parse(JSON.stringify(message)))) };
  (globalThis as Host).window = { webkit: { messageHandlers: { suitup: handler } } };
  return sent;
}

afterEach(() => {
  delete (globalThis as Host).window;
  delete (globalThis as { document?: unknown }).document;
});

describe('progress bridge message', () => {
  it('sends the text exactly as the web shows it', () => {
    const sent = hostApp();
    nativeProgress('Reading scan… 2/3');
    expect(sent).toEqual([{ type: 'progress', text: 'Reading scan… 2/3' }]);
  });

  it('clears with an explicit null when the open ends or fails', () => {
    const sent = hostApp();
    for (const text of ['Reading scan… 1/2', 'Reading scan… 2/2', null]) nativeProgress(text);
    expect(sent).toEqual([
      { type: 'progress', text: 'Reading scan… 1/2' },
      { type: 'progress', text: 'Reading scan… 2/2' },
      { type: 'progress', text: null },
    ]);
    // The key is kept, so the app reads a clear rather than a malformed message.
    expect(Object.keys(sent[2] as object)).toContain('text');
  });

  it('does nothing in a normal browser', () => {
    expect(isNative()).toBe(false);
    expect(() => nativeProgress('Reading scan… 1/1')).not.toThrow();
  });

  it('never throws when the app goes away mid-call', () => {
    hostApp(() => {
      throw new Error('handler gone');
    });
    expect(isNative()).toBe(true);
    expect(() => nativeProgress(null)).not.toThrow();
  });
});

const meta = (id: string, name: string, updatedAt: number): SavedDocMeta => ({
  id,
  name,
  pages: 2,
  createdAt: updatedAt,
  updatedAt,
  filled: 3,
  signed: false,
  thumb: 'data:image/jpeg;base64,AAAA',
});

const LIBRARY = [
  meta('a', 'Reseller_Agreement.pdf', 100),
  meta('b', 'Reseller_Agreement (2).pdf', 300),
  meta('c', 'Rental Application.pdf', 200),
  meta('d', 'reseller_agreement (3).PDF', 250),
];

describe('shortcuts lists', () => {
  it('folds "Fill again" copies into one template, most recently used first', () => {
    expect(templateList(LIBRARY)).toEqual([
      { id: 'reseller_agreement', name: 'Reseller Agreement' },
      { id: 'rental application', name: 'Rental Application' },
    ]);
  });

  it('keys a template by the name its copies share, whatever the copy number or case', () => {
    expect(templateKey('Lease.pdf')).toBe('lease');
    expect(templateKey('Lease (12).pdf')).toBe('lease');
    expect(templateKey('LEASE (2)')).toBe('lease');
    expect(templateKey('Lease · Acme Corp.pdf')).toBe('lease');
    expect(templateKey('Lease · Acme Corp (2).pdf')).toBe('lease');
    expect(templateKey('Lease (2) · signed.pdf')).toBe('lease');
    // A number that is part of the name is kept.
    expect(templateKey('Form (2024 edition).pdf')).toBe('form (2024 edition)');
  });

  it('fills a template from its newest copy', () => {
    expect(templateSource(LIBRARY, 'reseller_agreement')).toBe('b');
    expect(templateSource(LIBRARY, 'rental application')).toBe('c');
    expect(templateSource(LIBRARY, 'w-9')).toBeNull();
    expect(templateSource([], 'reseller_agreement')).toBeNull();
  });

  it('fills from a plain copy rather than a signed return or a batch row, unless nothing else is left', () => {
    const lease = [meta('p', 'Lease.pdf', 100), meta('s', 'Lease · signed.pdf', 400), meta('r', 'Lease · Acme Corp.pdf', 300)];
    expect(templateSource(lease, 'lease')).toBe('p');
    expect(templateSource([...lease, meta('q', 'Lease (2).pdf', 200)], 'lease')).toBe('q');
    expect(templateSource(lease.slice(1), 'lease')).toBe('s');
    // Listed by its latest use, under the plain name.
    expect(templateList([meta('x', 'Other.pdf', 350), ...lease])).toEqual([
      { id: 'lease', name: 'Lease' },
      { id: 'other', name: 'Other' },
    ]);
  });

  it('lists every document newest first, with display names and no previews', () => {
    const lists = shortcutLists(LIBRARY);
    expect(lists.docs).toEqual([
      { id: 'b', name: 'Reseller Agreement (2)', updatedAt: 300 },
      { id: 'd', name: 'reseller agreement (3)', updatedAt: 250 },
      { id: 'c', name: 'Rental Application', updatedAt: 200 },
      { id: 'a', name: 'Reseller Agreement', updatedAt: 100 },
    ]);
    expect(JSON.stringify(lists)).not.toContain('data:image');
    expect(shortcutLists([])).toEqual({ templates: [], docs: [] });
  });

  it('reaches the app as one "shortcuts" message', () => {
    const sent = hostApp();
    post('shortcuts', shortcutLists(LIBRARY.slice(2, 3)));
    expect(sent).toEqual([
      {
        type: 'shortcuts',
        templates: [{ id: 'rental application', name: 'Rental Application' }],
        docs: [{ id: 'c', name: 'Rental Application', updatedAt: 200 }],
      },
    ]);
  });
});

describe('library cards', () => {
  it('never calls a document signed while blanks are left, and says how many', () => {
    const card = (signed: boolean, left?: number) => librarySummary({ ...meta('r', 'Reseller_Agreement.pdf', 100), signed, left });
    expect(card(true, 46)).toMatchObject({ signed: false, left: 46, title: 'Reseller Agreement' });
    expect(card(true, 0)).toMatchObject({ signed: true, left: 0 });
    expect(card(false, 0)).toMatchObject({ signed: false, left: 0 });
    // Not counted yet: the key is still sent, as null, for DocSummary's optional `left`.
    expect(JSON.parse(JSON.stringify(card(true)))).toMatchObject({ signed: true, left: null });
  });

  it('calls a PDF that arrived signed (sealed, nothing placed) signed', () => {
    const sealed = (left?: number) => librarySummary({ ...meta('a', 'A1.pdf', 100), filled: 0, signed: false, sealed: true, left });
    expect(sealed(0)).toMatchObject({ signed: true, left: 0 });
    expect(sealed()).toMatchObject({ signed: true, left: null });
    expect(sealed(2)).toMatchObject({ signed: false, left: 2 });
  });
});

describe('fillTemplate', () => {
  function harness(docs: SavedDocMeta[]) {
    const calls: string[] = [];
    const actions = templateActions({
      list: async () => {
        calls.push('list');
        return docs;
      },
      close: async () => calls.push('close'),
      fillAgain: async (id: string, mode: FillAgainMode) => {
        calls.push(`fill ${id} ${mode}`);
      },
      missing: () => calls.push('missing'),
    });
    return { calls, ...actions };
  }

  it('closes the open document, then fills the newest copy again', async () => {
    const h = harness(LIBRARY);
    await h.fillTemplate('reseller_agreement', 'blank');
    expect(h.calls).toEqual(['list', 'close', 'fill b blank']);
  });

  it('keeps the signer\'s details only when asked, and starts blank otherwise', async () => {
    const h = harness(LIBRARY);
    await h.fillTemplate('rental application', 'mine');
    await h.fillTemplate('rental application');
    await h.fillTemplate('rental application', 'everything');
    expect(h.calls.filter((c) => c.startsWith('fill'))).toEqual(['fill c mine', 'fill c blank', 'fill c blank']);
  });

  it('leaves the open document alone when the template is gone', async () => {
    const h = harness(LIBRARY.slice(2));
    await h.fillTemplate('reseller_agreement (2)', 'blank');
    await h.fillTemplate('w-9', 'blank');
    expect(h.calls).toEqual(['list', 'missing', 'list', 'missing']);
  });

  it('is a method the app can call', async () => {
    expect(NATIVE_METHODS).toContain('fillTemplate');
    hostApp();
    (globalThis as { document?: unknown }).document = { documentElement: { classList: { add: () => undefined } } };
    initNative();
    const api = (globalThis as { window: { suitupNative?: Record<string, (...args: string[]) => Promise<null>> } }).window.suitupNative;
    // Nothing registered (no React tree here): the call resolves without doing anything.
    await expect(api?.fillTemplate('lease', 'blank')).resolves.toBeNull();
  });
});

describe('undo from the app while typing on the page', () => {
  // The Mac's Edit › Undo calls suitupNative.undo() whenever the web view has focus. While a box on the page takes
  // typing, the typing is undone there (as in a browser), not the document behind it: before, ⌘Z in a new text box
  // removed the box, and ⌘Z in Send for signature's name field undid the auto-fill behind the dialog.
  const el = (tagName: string, extra: object = {}) => ({ tagName, ...extra }) as unknown as Element;

  it('treats text boxes, text inputs and editable areas as typing', () => {
    expect(typingIn(el('TEXTAREA'))).toBe(true);
    for (const type of ['text', 'search', 'email', 'tel', 'url', 'password', 'number', 'TEXT']) expect(typingIn(el('INPUT', { type }))).toBe(true);
    expect(typingIn(el('DIV', { isContentEditable: true }))).toBe(true);
  });

  it('leaves undo to the document everywhere else', () => {
    expect(typingIn(null)).toBe(false);
    expect(typingIn(el('BODY'))).toBe(false);
    expect(typingIn(el('BUTTON'))).toBe(false);
    // A checked form box is a document edit, so the document undoes it.
    for (const type of ['checkbox', 'radio', 'range', 'file', 'button']) expect(typingIn(el('INPUT', { type }))).toBe(false);
  });
});
