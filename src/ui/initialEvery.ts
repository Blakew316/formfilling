/**
 * "Initial every page": saved initials on each page that has none yet, on the page's own
 * initials blank when it has one, otherwise in clear space near the bottom-right corner.
 * Clear space is read from a small render of each page (src/engine/clearSpot.ts), so printed
 * text, rules, stamps and scanned ink are all avoided, as are blanks and earlier fill-ins.
 */
import { ownerOf } from '../engine/autofill';
import { Occupancy, chooseSpots, initialsSize, initialsTargets } from '../engine/clearSpot';
import { itemBox } from '../engine/pages';
import type { Profile } from '../engine/profile';
import type { ImageItem, Item } from '../engine/types';
import { newId } from '../state/editor';
import type { SavedInk } from '../state/storage';
import { viewportOf } from '../pdf/orient';
import type { OpenDocument } from './context';
import { inkForField } from './fill';
import { textWidth } from './textMetrics';

/** Render resolution for reading where the ink is: enough to see hairlines, cheap enough for long contracts. */
const SCALE = 0.75;

async function occupancy(doc: OpenDocument, index: number, items: Item[]): Promise<Occupancy> {
  const info = doc.pages[index];
  const occ = new Occupancy(info.width, info.height);
  try {
    const page = await doc.proxy.getPage(index + 1);
    const viewport = viewportOf(page, SCALE, info.turn);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const image = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
    // iOS counts canvas memory until collection; a zero-size canvas gives it back now.
    canvas.width = canvas.height = 0;
    occ.markInk(image, SCALE);
  } catch {
    // Without a render the blanks and fill-ins below still keep the initials off the obvious places.
  }
  for (const f of doc.fields) if (f.page === index) occ.markRect(f.rect, 2);
  for (const w of doc.widgets) if (w.page === index) occ.markRect(w.rect, 2);
  for (const it of items) {
    if (it.page !== index) continue;
    const box = itemBox(it, textWidth);
    occ.markRect({ x: it.x, y: it.y, w: box.w, h: box.h }, 2);
  }
  return occ;
}

export interface InitialsResult {
  items: ImageItem[];
  /** Pages that received initials. */
  pages: number;
  /** Pages with no clear space, where the initials sit over existing content. */
  covered: number;
}

export async function initialEveryPage(doc: OpenDocument, items: Item[], ink: SavedInk, profile: Profile): Promise<InitialsResult> {
  const targets = initialsTargets(doc.pages.length, doc.fields, items, (f) => ownerOf(f, doc.blocks, profile) === 'other');
  const out: ImageItem[] = targets.flatMap((t) => t.fields.map((f) => inkForField(f, ink, 'initials')));
  const loose = targets.filter((t) => !t.fields.length);
  const size = initialsSize(ink.aspect);
  const maps: Occupancy[] = [];
  for (const t of loose) maps.push(await occupancy(doc, t.page, items));
  const spots = chooseSpots(maps, size.w, size.h);
  loose.forEach((t, i) => {
    out.push({ id: newId(), type: 'image', page: t.page, x: spots[i].x, y: spots[i].y, w: size.w, h: size.h, src: ink.src, role: 'initials' });
  });
  return { items: out, pages: targets.length, covered: spots.filter((s) => s.covered).length };
}
