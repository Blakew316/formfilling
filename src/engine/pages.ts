/**
 * Page edits (turn, delete, move, insert) as plain data, and what they do to the things placed on the pages.
 *
 * An edit becomes a plan: the new document's pages in order, each taken from the current document
 * (possibly turned), from another PDF, or blank. pageEdit.ts writes the plan into the file;
 * `remapItems` moves placed items along with their pages so nothing lands on the wrong sheet.
 * No pdf.js or pdf-lib here, so the tests drive it directly.
 */
import { remapSkipped } from './blanks';
import type { BoxItem, Item, LineItem, PageInfo, PenItem } from './types';

/** Clockwise quarter turns, in degrees. */
export type Turn = 0 | 90 | 180 | 270;

/** One page of the edited document. */
export type PageSource =
  /** `byHand`: the person turned it, so it is shown as the file says from now on (TURNED_KEY). */
  | { from: 'doc'; index: number; turn: Turn; byHand?: true }
  | { from: 'blank'; width: number; height: number }
  /** A page of the PDF being inserted, by its index in that file. */
  | { from: 'insert'; index: number };

export type PageOp =
  | { type: 'rotate'; page: number; by: 90 | -90 | 180 }
  | { type: 'delete'; pages: number[] }
  /** `to` is the page's position in the resulting order. */
  | { type: 'move'; from: number; to: number }
  | { type: 'blank'; at: number; width: number; height: number }
  /** Inserts `count` pages of another PDF so its first page lands at position `at`. */
  | { type: 'insert'; at: number; count: number };

/**
 * Document information entry listing the pages (1-based, space-separated) the person turned by hand. Those are
 * shown as the file says; any other page whose text runs sideways is turned in the view (src/pdf/orient.ts), so
 * without this a page turned on purpose would be turned straight back.
 */
export const TURNED_KEY = 'SuitUpTurned';

/** Page indices (0-based) listed in a TURNED_KEY value; anything else lists none. */
export function parseTurned(value: unknown): Set<number> {
  const out = new Set<number>();
  if (typeof value !== 'string') return out;
  for (const part of value.split(/[\s,]+/)) if (/^[1-9]\d{0,5}$/.test(part)) out.add(Number(part) - 1);
  return out;
}

/** A TURNED_KEY value for page indices (0-based). */
export function formatTurned(pages: Iterable<number>): string {
  return [...new Set(pages)].sort((a, b) => a - b).map((i) => i + 1).join(' ');
}

export function normalTurn(degrees: number): Turn {
  return ((((Math.round(degrees / 90) * 90) % 360) + 360) % 360) as Turn;
}

/** The plan for a document of `count` pages after one edit. Out-of-range pages are ignored. */
export function planFor(op: PageOp, count: number): PageSource[] {
  const plan: PageSource[] = Array.from({ length: count }, (_, index) => ({ from: 'doc', index, turn: 0 }));
  const clamp = (at: number) => Math.min(Math.max(0, Math.round(at)), count);
  switch (op.type) {
    case 'rotate':
      return plan.map((p) => (p.from === 'doc' && p.index === op.page ? { ...p, turn: normalTurn(op.by) } : p));
    case 'delete': {
      const gone = new Set(op.pages);
      return plan.filter((p) => p.from !== 'doc' || !gone.has(p.index));
    }
    case 'move': {
      if (op.from < 0 || op.from >= count) return plan;
      const [page] = plan.splice(op.from, 1);
      plan.splice(Math.min(Math.max(0, op.to), plan.length), 0, page);
      return plan;
    }
    case 'blank':
      plan.splice(clamp(op.at), 0, { from: 'blank', width: op.width, height: op.height });
      return plan;
    case 'insert':
      plan.splice(clamp(op.at), 0, ...Array.from({ length: op.count }, (_, index): PageSource => ({ from: 'insert', index })));
      return plan;
  }
}

/**
 * The plan as the file needs it. The view turns a page whose text runs sideways (PageInfo.turn) without touching
 * the file, and plans are made from the pages as shown; a page the person turns is written turned from how they
 * saw it, and marked so the view never turns it back to its text.
 */
export function filePlan(plan: PageSource[], pages: readonly Pick<PageInfo, 'turn'>[]): PageSource[] {
  return plan.map((p) => (p.from === 'doc' && p.turn ? { ...p, turn: normalTurn(p.turn + (pages[p.index]?.turn ?? 0)), byHand: true } : p));
}

/** True when the plan leaves the document exactly as it is. */
export function isIdentity(plan: PageSource[], count: number): boolean {
  return plan.length === count && plan.every((p, i) => p.from === 'doc' && p.index === i && p.turn === 0);
}

/**
 * Converts a drop position in a page list into a move. `slot` is the gap the page was dropped in:
 * 0 is before the first page, `count` after the last. Returns null when the page would not move.
 */
export function moveForDrop(from: number, slot: number): PageOp | null {
  const to = slot > from ? slot - 1 : slot;
  return to === from ? null : { type: 'move', from, to };
}

/** Where a point on a page ends up after the page is turned clockwise; `w` and `h` are the page's size before turning. */
export function turnPoint(x: number, y: number, w: number, h: number, turn: Turn): [number, number] {
  switch (turn) {
    case 0:
      return [x, y];
    case 90:
      return [h - y, x];
    case 180:
      return [w - x, h - y];
    case 270:
      return [y, w - x];
  }
}

export interface Box {
  w: number;
  h: number;
}

/** Size of an item on the page; text needs a measurement the caller provides. */
export function itemBox(item: Item, textWidth: (text: string, fontSize: number) => number): Box {
  switch (item.type) {
    case 'image':
    case 'box':
    case 'pen':
      return { w: item.w, h: item.h };
    case 'check':
      return { w: item.size, h: item.size };
    case 'line':
      return { w: Math.abs(item.dx), h: Math.abs(item.dy) };
    case 'text': {
      if (item.spans?.length) return { w: Math.max(...item.spans.map((s) => s.dx + textWidth(s.text, s.fontSize ?? item.fontSize))), h: item.fontSize * 1.2 };
      const lines = item.text.split('\n');
      return { w: Math.max(...lines.map((l) => textWidth(l, item.fontSize))), h: item.fontSize * 1.2 * lines.length };
    }
  }
}

/**
 * Markup belongs to the print under it, so on a turned page it turns with the sheet: a highlight
 * still covers its words, a strike line still crosses them, a drawing keeps its shape.
 */
function turnMarkup<T extends BoxItem | LineItem | PenItem>(item: T, w: number, h: number, turn: Turn): T {
  const [ax, ay] = turnPoint(item.x, item.y, w, h, turn);
  if (item.type === 'line') {
    const [bx, by] = turnPoint(item.x + item.dx, item.y + item.dy, w, h, turn);
    return { ...item, x: ax, y: ay, dx: bx - ax, dy: by - ay };
  }
  const [bx, by] = turnPoint(item.x + item.w, item.y + item.h, w, h, turn);
  const x = Math.min(ax, bx);
  const y = Math.min(ay, by);
  const turned = { ...item, x, y, w: Math.abs(bx - ax), h: Math.abs(by - ay) };
  if (item.type !== 'pen') return turned;
  const strokes = item.strokes.map((s) =>
    s.flatMap((_, i) => {
      if (i % 2) return [];
      const [px, py] = turnPoint(item.x + s[i], item.y + s[i + 1], w, h, turn);
      return [px - x, py - y];
    }),
  );
  return { ...turned, strokes };
}

/**
 * Moves placed items to their pages' new positions. Items on deleted pages are dropped.
 * On a turned page an item keeps its centre on the same spot of the sheet and stays upright,
 * and loses its link to a detected blank (the blanks are found again on the turned page).
 * Links to blanks on pages that only moved are renumbered, since blank ids carry the page number.
 */
export function remapItems(items: Item[], plan: PageSource[], pages: Pick<PageInfo, 'width' | 'height'>[], boxOf: (item: Item) => Box): Item[] {
  const target = new Map<number, { index: number; turn: Turn }>();
  plan.forEach((p, index) => {
    if (p.from === 'doc') target.set(p.index, { index, turn: p.turn });
  });
  const out: Item[] = [];
  for (const item of items) {
    const to = target.get(item.page);
    if (!to) continue;
    if (to.turn === 0) {
      const { fieldId } = item;
      out.push(fieldId?.startsWith(`p${item.page}-`) ? { ...item, page: to.index, fieldId: `p${to.index}-${fieldId.slice(`p${item.page}-`.length)}` } : { ...item, page: to.index });
      continue;
    }
    const size = pages[item.page];
    if (item.type === 'box' || item.type === 'line' || item.type === 'pen') {
      out.push({ ...turnMarkup(item, size.width, size.height, to.turn), page: to.index });
      continue;
    }
    const box = boxOf(item);
    const [cx, cy] = turnPoint(item.x + box.w / 2, item.y + box.h / 2, size.width, size.height, to.turn);
    const sideways = to.turn === 90 || to.turn === 270;
    const pageW = sideways ? size.height : size.width;
    const pageH = sideways ? size.width : size.height;
    const { fieldId: _dropped, ...rest } = item;
    out.push({
      ...rest,
      page: to.index,
      x: Math.min(Math.max(0, cx - box.w / 2), Math.max(0, pageW - box.w)),
      y: Math.min(Math.max(0, cy - box.h / 2), Math.max(0, pageH - box.h)),
    });
  }
  return out;
}

/** What content placed on the pages carries that turning a page in the view changes (src/state/editor.ts Content). */
interface Placed {
  items: Item[];
  skipped?: string[];
  /** Each page's view turn when the items were placed (Content.turns); absent means none was turned. */
  turns?: Turn[];
}

/**
 * Each page's view turn (PageInfo.turn) in page order, as content placed on the pages records it: undefined while
 * no page is turned, so a document shown as its file says records nothing new.
 */
export function turnsOf(pages: readonly Pick<PageInfo, 'turn'>[]): Turn[] | undefined {
  const turns = pages.map((p) => normalTurn(p.turn ?? 0));
  return turns.some(Boolean) ? turns : undefined;
}

/** The turn `turns` records for page `index`: 0 for a page it does not list and for anything not a quarter turn. */
function turnAt(turns: unknown, index: number): Turn {
  const value = Array.isArray(turns) ? (turns[index] as unknown) : undefined;
  return value === 90 || value === 180 || value === 270 ? value : 0;
}

/** `content` recording that its items are placed on `pages` as they are shown now. */
export function withTurns<C extends Placed>(content: C, pages: readonly Pick<PageInfo, 'turn'>[]): C {
  const turns = turnsOf(pages);
  if (JSON.stringify(content.turns ?? null) === JSON.stringify(turns ?? null)) return content;
  const { turns: _was, ...rest } = content;
  return (turns ? { ...rest, turns } : rest) as C;
}

/**
 * Saved content brought onto the pages as they are shown now. The view turns a page whose text runs sideways
 * (PageInfo.turn, src/pdf/orient.ts) and items are placed on the page as shown; content records the turns it was
 * placed under (withTurns), and content saved before turns were recorded was placed on every page as the file
 * shows it. An item on a page shown turned another way now moves as turning the page by hand moves it (remapItems):
 * it keeps its centre on the same spot of the sheet and stays upright, and its link to a blank and the skipped
 * blanks on that page go (the blanks are found again on the page as shown). Items on other pages stay as they are.
 */
export function alignContent<C extends Placed>(content: C, pages: readonly Pick<PageInfo, 'width' | 'height' | 'turn'>[], boxOf: (item: Item) => Box): C {
  const plan = pages.map((p, index): PageSource & { from: 'doc' } => ({ from: 'doc', index, turn: normalTurn((p.turn ?? 0) - turnAt(content.turns, index)) }));
  if (plan.every((p) => p.turn === 0)) return withTurns(content, pages);
  // Each page as the items were placed on it: a quarter turn since then swaps its sides.
  const placed = pages.map((p, i) => (plan[i].turn % 180 ? { width: p.height, height: p.width } : { width: p.width, height: p.height }));
  const items = content.items.map((it) => (plan[it.page]?.turn ? (remapItems([it], plan, placed, boxOf)[0] ?? it) : it));
  const skipped = content.skipped && remapSkipped(content.skipped, plan);
  return withTurns({ ...content, items, ...(skipped && { skipped }) }, pages);
}

/** The page that should be in view after an edit, as an index into the new document. */
export function focusAfter(op: PageOp, count: number): number {
  const last = Math.max(0, count - 1);
  switch (op.type) {
    case 'rotate':
      return Math.min(op.page, last);
    case 'delete':
      return Math.min(Math.min(...op.pages), last);
    case 'move':
      return Math.min(op.to, last);
    case 'blank':
    case 'insert':
      return Math.min(op.at, last);
  }
}
