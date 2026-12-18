/**
 * The pen colour: black or blue (blue ink is common on signed agreements). One remembered
 * choice applies to new text, check marks, strike lines, pen drawings and the saved signature
 * and initials; choosing a colour while an item is selected recolours that item as well.
 */
import { useCallback } from 'react';
import type { Item } from '../engine/types';
import type { InkId, SavedInk } from '../state/storage';
import { useWorkspace } from './context';
import { INK_COLORS } from './ink';

export const INK_IDS: InkId[] = ['black', 'blue'];

/** Colour stored on text and marks. Black is the default and is stored as no colour at all. */
export function inkHex(id: InkId | undefined): string | undefined {
  return id === 'blue' ? INK_COLORS[1].value : undefined;
}

/** Colour used for signature pixels, which always carry their colour. */
export function signatureHex(id: InkId): string {
  return INK_COLORS.find((c) => c.id === id)!.value;
}

/** Which pen a stored colour came from. */
export function inkIdOf(hex: string | undefined): InkId {
  return hex && hex.toLowerCase() === INK_COLORS[1].value ? 'blue' : 'black';
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Gives every new item that takes a colour the current pen colour. */
export function withInk(items: Item[], id: InkId | undefined): Item[] {
  const hex = inkHex(id);
  if (!hex) return items;
  return items.map((it) => ((it.type === 'text' || it.type === 'check' || it.type === 'line' || it.type === 'pen') && !it.color ? { ...it, color: hex } : it));
}

/** Repaints every pixel in one colour while keeping its coverage, so antialiased edges stay smooth. */
export function tintPixels(data: Uint8ClampedArray, rgb: [number, number, number]): void {
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
  }
}

const tinted = new Map<string, Promise<string>>();

/** A PNG data URL repainted in `hex`. Results are cached, so switching back and forth is instant. */
export function tintSrc(src: string, hex: string): Promise<string> {
  const key = `${hex}|${src}`;
  let job = tinted.get(key);
  if (!job) {
    job = new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const c = canvas.getContext('2d')!;
        c.drawImage(img, 0, 0);
        const data = c.getImageData(0, 0, canvas.width, canvas.height);
        tintPixels(data.data, hexToRgb(hex));
        c.putImageData(data, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Could not read the ink image'));
      img.src = src;
    });
    tinted.set(key, job);
    job.catch(() => tinted.delete(key));
  }
  return job;
}

export async function tintInk(ink: SavedInk, id: InkId): Promise<SavedInk> {
  return { ...ink, src: await tintSrc(ink.src, signatureHex(id)) };
}

/** Recolours one item in place: text and marks take the colour, ink is repainted, boxes are left alone. */
export async function recolored(item: Item, id: InkId): Promise<Item> {
  if (item.type === 'image') return { ...item, src: await tintSrc(item.src, signatureHex(id)) };
  if (item.type === 'text' || item.type === 'check' || item.type === 'line' || item.type === 'pen') return { ...item, color: inkHex(id) };
  return item;
}

/** The current pen colour and a setter that remembers it, repaints saved ink and recolours the selection. */
export function useInk() {
  const { saved, updateSaved, state, dispatch } = useWorkspace();
  const ink: InkId = saved.inkColor ?? 'black';
  const setInk = useCallback(
    async (id: InkId, options: { selection?: boolean; except?: 'signature' | 'initials' } = {}) => {
      const selected = options.selection === false ? undefined : state.present.items.find((it) => it.id === state.selectedId);
      const same = selected && selected.type !== 'image' && 'color' in selected && inkIdOf(selected.color) === id;
      if (selected && selected.type !== 'box' && !same) {
        const next = await recolored(selected, id);
        // Only the colour is taken from `next`, so a move made while ink was repainting is kept.
        const paint = (it: Item): Item =>
          it.type === 'image' && next.type === 'image' ? { ...it, src: next.src } : 'color' in next && it.type !== 'image' && it.type !== 'box' ? { ...it, color: next.color } : it;
        dispatch({ type: 'edit', update: (c) => ({ ...c, items: c.items.map((it) => (it.id === selected.id ? paint(it) : it)) }) });
      }
      if (id === ink) return;
      updateSaved({ inkColor: id === 'black' ? undefined : id });
      const roles = (['signature', 'initials'] as const).filter((r) => r !== options.except && saved[r]);
      const repainted = await Promise.all(roles.map((r) => tintInk(saved[r]!, id).catch(() => saved[r]!)));
      if (roles.length) updateSaved(Object.fromEntries(roles.map((r, i) => [r, repainted[i]])));
    },
    [dispatch, ink, saved, state.present.items, state.selectedId, updateSaved],
  );
  return { ink, setInk };
}
