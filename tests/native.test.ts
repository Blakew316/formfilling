/**
 * The "progress" bridge message: while a scanned PDF is read, the app (which covers the page with its own
 * screens) shows the same text the web start screen shows, and clears it when the open ends.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { isNative, nativeProgress } from '../src/native/bridge';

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
