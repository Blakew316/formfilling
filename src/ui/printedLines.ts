/**
 * The printed words of each page (src/ui/guideQuestion.ts), read from the PDF once and kept for the document,
 * so Step by step can name a blank, frame the page on its caption and keep its mark clear of the words over it
 * while it renders, instead of waiting on pdf.js each time. A page is read the first time it is asked for
 * (loadLines); until it has been read it has no lines (undefined), and whoever shows them hears when they come
 * in (onLines, usePageLines). The guide asks for the pages of the steps ahead before they come up.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { pageLines, type TextLine } from './guideQuestion';

interface Store {
  lines: Map<number, TextLine[]>;
  reading: Map<number, Promise<TextLine[]>>;
  listeners: Set<() => void>;
}

/** One store per open PDF: a page edit opens another, whose pages are read afresh. */
const stores = new WeakMap<PDFDocumentProxy, Store>();

function storeOf(proxy: PDFDocumentProxy): Store {
  let store = stores.get(proxy);
  if (!store) stores.set(proxy, (store = { lines: new Map(), reading: new Map(), listeners: new Set() }));
  return store;
}

/** The page's lines if they have been read, else undefined. */
export function linesNow(proxy: PDFDocumentProxy, page: number): TextLine[] | undefined {
  return stores.get(proxy)?.lines.get(page);
}

/**
 * Reads the page's lines, unless they are read or being read already. A page that cannot be read has none.
 * `turn` is the page's turn in the view (PageInfo.turn), fixed for an open file, so lines and fields share one
 * set of points.
 */
export function loadLines(proxy: PDFDocumentProxy, page: number, turn?: number): Promise<TextLine[]> {
  const store = storeOf(proxy);
  const have = store.lines.get(page);
  if (have) return Promise.resolve(have);
  let reading = store.reading.get(page);
  if (!reading) {
    reading = pageLines(proxy, page, turn)
      .catch((): TextLine[] => [])
      .then((lines) => {
        store.reading.delete(page);
        store.lines.set(page, lines);
        for (const listener of [...store.listeners]) listener();
        return lines;
      });
    store.reading.set(page, reading);
  }
  return reading;
}

/** Hears each time another page of the document has been read. */
export function onLines(proxy: PDFDocumentProxy, listener: () => void): () => void {
  const store = storeOf(proxy);
  store.listeners.add(listener);
  return () => void store.listeners.delete(listener);
}

/**
 * The page's lines, asked for if need be; undefined until they are read (the component renders again then) or
 * for no page. `turn` is the page's turn in the view, as for loadLines.
 */
export function usePageLines(proxy: PDFDocumentProxy, page: number | null | undefined, turn?: number): TextLine[] | undefined {
  const subscribe = useCallback((listener: () => void) => onLines(proxy, listener), [proxy]);
  const read = useCallback(() => (page == null ? undefined : linesNow(proxy, page)), [proxy, page]);
  const lines = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    if (page != null && !lines) void loadLines(proxy, page, turn);
  }, [proxy, page, lines, turn]);
  return lines;
}
