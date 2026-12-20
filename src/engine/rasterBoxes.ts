/**
 * The small squares and cells of a scanned form, from its pixels: checkboxes found as outlined blobs
 * of ink, and boxes and comb cells closed on four sides by ruled lines already found.
 *
 * Split from raster.ts, which finds the lines and calls these. Pixel coordinates, y grows downward.
 */
import type { PixelLine, PixelRect, Raster } from './raster';

/** Connected blobs of ink, by run-length labelling. Returns each blob's runs so it can be erased. */
export function blobs(ink: Raster) {
  const { width: w, height: h, data } = ink;
  let ry = new Int32Array(1 << 16);
  let rs = new Int32Array(1 << 16);
  let re = new Int32Array(1 << 16);
  let parent = new Int32Array(1 << 16);
  let n = 0;
  const find = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  let prevStart = 0;
  let prevEnd = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const rowStart = n;
    let p = prevStart;
    let x = 0;
    while (x < w) {
      if (!data[row + x]) {
        x++;
        continue;
      }
      const s = x;
      while (x < w && data[row + x]) x++;
      if (n === ry.length) {
        const grow = (a: Int32Array) => {
          const b = new Int32Array(a.length * 2);
          b.set(a);
          return b;
        };
        ry = grow(ry);
        rs = grow(rs);
        re = grow(re);
        parent = grow(parent);
      }
      ry[n] = y;
      rs[n] = s;
      re[n] = x - 1;
      parent[n] = n;
      // 8-connected with runs in the previous row.
      while (p < prevEnd && re[p] < s - 1) p++;
      for (let q = p; q < prevEnd && rs[q] <= x; q++) {
        const a = find(q);
        const b = find(n);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
      n++;
    }
    prevStart = rowStart;
    prevEnd = n;
  }
  const stats = new Map<number, { x0: number; y0: number; x1: number; y1: number; count: number; runs: number[] }>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    let st = stats.get(root);
    if (!st) stats.set(root, (st = { x0: rs[i], y0: ry[i], x1: re[i], y1: ry[i], count: 0, runs: [] }));
    st.x0 = Math.min(st.x0, rs[i]);
    st.x1 = Math.max(st.x1, re[i]);
    st.y1 = Math.max(st.y1, ry[i]);
    st.count += re[i] - rs[i] + 1;
    st.runs.push(ry[i], rs[i], re[i]);
  }
  return [...stats.values()];
}

/**
 * True when the blob is a square outline: four straight edges and a mostly empty inside.
 * Edges are checked on `faint`, a lighter cut of the same image, since a box's thin side can fall
 * just short of the ink threshold on a low-resolution scan.
 */
export function isBox(ink: Raster, faint: Raster, b: { x0: number; y0: number; x1: number; y1: number }): boolean {
  const { width: w } = ink;
  const data = faint.data;
  const bw = b.x1 - b.x0 + 1;
  const bh = b.y1 - b.y0 + 1;
  const edge = Math.max(2, Math.round(Math.min(bw, bh) * 0.14));
  const rowCover = (y: number) => {
    let c = 0;
    for (let x = b.x0; x <= b.x1; x++) c += data[y * w + x];
    return c / bw;
  };
  const colCover = (x: number) => {
    let c = 0;
    for (let y = b.y0; y <= b.y1; y++) c += data[y * w + x];
    return c / bh;
  };
  const best = (from: number, to: number, cover: (i: number) => number) => {
    let m = 0;
    for (let i = from; i <= to; i++) m = Math.max(m, cover(i));
    return m;
  };
  const top = best(b.y0, b.y0 + edge - 1, rowCover) >= 0.8;
  const bottom = best(b.y1 - edge + 1, b.y1, rowCover) >= 0.8;
  const left = best(b.x0, b.x0 + edge - 1, colCover) >= 0.8;
  const right = best(b.x1 - edge + 1, b.x1, colCover) >= 0.8;
  // One upright side may be lost to a hairline too pale to survive the scan; such a box must
  // then be truly square and empty, so letters like E do not pass. Its blob ends where the ink of
  // the top and bottom bars does, which can stop up to one edge band short of the lost hairline.
  const sides = Number(left) + Number(right);
  if (!top || !bottom || !sides) return false;
  const slack = 0.12 * Math.max(bw, bh);
  if (sides === 1 && (bw - bh > slack || bh - bw > slack + edge)) return false;
  const corner = (cx: number, cy: number, sx: number, sy: number) => {
    let c = 0;
    for (let dy = 0; dy < edge; dy++) for (let dx = 0; dx < edge; dx++) c += data[(cy + sy * dy) * w + cx + sx * dx];
    return c / (edge * edge);
  };
  const tl = corner(b.x0, b.y0, 1, 1);
  const bl = corner(b.x0, b.y1, 1, -1);
  const tr = corner(b.x1, b.y0, -1, 1);
  const br = corner(b.x1, b.y1, -1, -1);
  // Wall thickness: the run of ink met walking in from the middle of a side. A blurred fringe less
  // than one edge band deep, which the bounding box can take in from elsewhere along the side, is
  // stepped over first.
  const wall = (x: number, y: number, dx: number, dy: number, limit: number) => {
    let i = 0;
    while (i < edge && !data[(y + dy * i) * w + x + dx * i]) i++;
    if (i === edge) return 0;
    let n = 0;
    while (i + n < limit && data[(y + dy * (i + n)) * w + x + dx * (i + n)]) n++;
    return n;
  };
  const midX = (b.x0 + b.x1) >> 1;
  const midY = (b.y0 + b.y1) >> 1;
  const size = Math.min(bw, bh);
  const thin = Math.max(2, size * 0.22);
  const wallT = wall(midX, b.y0, 0, 1, bh);
  const wallB = wall(midX, b.y1, 0, -1, bh);
  const wallL = wall(b.x0, midY, 1, 0, bw);
  const wallR = wall(b.x1, midY, -1, 0, bw);
  // A side lost to the scan was a hairline, so little or no ink is left across its middle. The
  // round side of a D also falls short of the corners, but it is heavy in the middle.
  if ((!left && wallL > thin) || (!right && wallR > thin)) return false;
  // Square corners: letters such as O, D and B are rounded at one side or more.
  // One corner of a full box may be weaker, where a drop shadow starts or a corner prints pale.
  // On a lost side the top and bottom bars must still run square to the corners (a D curves away).
  const present = [...(left ? [tl, bl] : []), ...(right ? [tr, br] : [])].sort((p, q) => p - q);
  const lost = left ? (right ? [] : [tr, br]) : [tl, bl];
  const plain = present[0] >= (sides === 2 ? 0.3 : 0.5) && present[1] >= 0.5 && lost.every((c) => c >= 0.25);
  // A drop shadow (❑): a thin outline, and on two sides heavier walls that meet in a solid corner.
  // Cast down and right, it notches the two corners of the bounding box where its arms start (top
  // right, where the right arm begins below the outline's top, and bottom left), so those two may be
  // weak as long as the shadow's corner and the outline's own, on the other diagonal, are square.
  const toRight = wallR > wallL;
  const down = wallB > wallT;
  const [shadowUpright, outlineUpright] = toRight ? [wallR, wallL] : [wallL, wallR];
  const [shadowBar, outlineBar] = down ? [wallB, wallT] : [wallT, wallB];
  // Each shadow wall is heavier than the outline wall across from it; a lost side leaves little to
  // measure, so there the shadow's upright is held against the outline's bar.
  const shadow =
    shadowUpright > (sides === 2 ? outlineUpright : outlineBar) && shadowBar > outlineBar && Math.max(outlineUpright, outlineBar) <= thin;
  const shadowCorner = toRight ? (down ? br : tr) : down ? bl : tl;
  const outlineCorner = toRight ? (down ? tl : bl) : down ? tr : br;
  // The outline's corner may be on the lost side, where only its bars are left; the lost side's
  // other corner is where the shadow's bar starts.
  const shadowed = shadow && shadowCorner >= 0.75 && outlineCorner >= ((toRight ? left : right) ? 0.5 : 0.25);
  if (!plain && !shadowed) return false;
  const notched = present[0] < 0.5;
  // Thin walls: a bold letter's strokes are thick for its size, a printed box's are not.
  // Two walls may be heavier, for boxes drawn with a drop shadow (❑).
  const walls = (sides === 2 || shadow ? [wallT, wallB, wallL, wallR] : [wallT, wallB, left ? wallL : wallR]).sort((p, q) => p - q);
  if (walls[1] > thin || walls[walls.length - 1] > size * 0.4) return false;
  // The inside starts a quarter of the way in, or past the wall where a wall is thicker: a shadow's
  // arms, spread by blur, reach further in than that.
  let inside = 0;
  let area = 0;
  const ix0 = b.x0 + Math.max(Math.round(bw * 0.25), wallL);
  const ix1 = b.x1 - Math.max(Math.round(bw * 0.25), wallR);
  const iy0 = b.y0 + Math.max(Math.round(bh * 0.25), wallT);
  const iy1 = b.y1 - Math.max(Math.round(bh * 0.25), wallB);
  for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) (inside += ink.data[y * w + x]), area++;
  // A full box may hold a tick or cross; a notched one must be empty, or letters run together pass.
  return area > 0 && inside / area < (sides === 1 ? 0.08 : notched ? 0.15 : 0.4);
}

/**
 * Rectangles 4-30pt on a side closed by found lines: a line along the top and bottom, and two uprights
 * that cross both with no other upright between them. Comb cells and grid tables draw their boxes this
 * way, and the lines' erasure leaves no outline for blobs to find; the PDF reader gets the same boxes
 * from the drawing (src/pdf/extract.ts). A line between the top and bottom across most of the width
 * splits the space, so it is not one cell. `scale` is pixels per point.
 */
export function gridCells(h: PixelLine[], v: PixelLine[], scale: number): PixelRect[] {
  const lo = 4 * scale;
  const hi = 30.5 * scale;
  const tol = Math.max(2, 1.5 * scale);
  const rows = [...h].sort((a, b) => a.at - b.at);
  const out: PixelRect[] = [];
  for (let i = 0; i < rows.length; i++) {
    const top = rows[i];
    for (let j = i + 1; j < rows.length; j++) {
      const bottom = rows[j];
      const gap = bottom.at - top.at;
      if (gap < lo) continue;
      if (gap > hi) break;
      const x0 = Math.max(top.from, bottom.from) - tol;
      const x1 = Math.min(top.to, bottom.to) + tol;
      if (x1 - x0 < lo) continue;
      const sides = v
        .filter((u) => u.at >= x0 && u.at <= x1 && u.from <= top.at + tol + top.t / 2 && u.to >= bottom.at - tol - bottom.t / 2)
        .sort((a, b) => a.at - b.at);
      for (let k = 1; k < sides.length; k++) {
        const left = sides[k - 1].at;
        const right = sides[k].at;
        const w = right - left;
        if (w < lo || w > hi) continue;
        // Another line through the middle of the space makes two shorter cells, found with that line.
        const split = rows.some(
          (m) => m !== top && m !== bottom && m.at > top.at + tol && m.at < bottom.at - tol && Math.min(m.to, right) - Math.max(m.from, left) > 0.5 * w,
        );
        if (!split) out.push({ x: left, y: top.at, w, h: gap });
      }
    }
  }
  return out;
}
