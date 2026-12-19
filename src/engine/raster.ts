/**
 * Reads the drawn structure of a scanned page from its pixels: ink versus paper, how far the
 * scan is turned, and the ruled lines and small squares a form is built from.
 *
 * A scan has no drawing commands, so this stands in for extractRules in src/pdf/extract.ts.
 * Pure functions over plain typed arrays, in pixel coordinates (y grows downward), so they run
 * the same in the browser and in tests. src/pdf/scan.ts renders the page and converts the
 * results to page units.
 */

/** A grayscale or ink image, one byte per pixel, row by row. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface PixelLine {
  /** Centre of the stroke across its length, and its two ends along it. */
  at: number;
  from: number;
  to: number;
  /** Stroke thickness. */
  t: number;
}

export interface PixelRules {
  h: PixelLine[];
  v: PixelLine[];
  boxes: { x: number; y: number; w: number; h: number }[];
}

/** Luminance of RGBA pixels. */
export function toGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Raster {
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return { width, height, data };
}

/**
 * Evens out lighting (shadows, a darker corner on a photo) by dividing each pixel by the local
 * paper brightness, then picks a single ink threshold for the whole page.
 * Returns the evened-out image (paper near 255) and the threshold below which a pixel is ink.
 */
export function flatten(gray: Raster): { image: Raster; threshold: number } {
  const { width: w, height: h, data } = gray;
  const B = 32;
  const bw = Math.ceil(w / B);
  const bh = Math.ceil(h / B);
  const tile = new Uint8Array(bw * bh);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const trow = ((y / B) | 0) * bw;
    for (let x = 0; x < w; x++) {
      const v = data[row + x];
      const t = trow + ((x / B) | 0);
      if (v > tile[t]) tile[t] = v;
    }
  }
  // A tile filled by a large dark mark borrows the paper level of its neighbours.
  const paper = new Uint8Array(bw * bh);
  for (let ty = 0; ty < bh; ty++) {
    for (let tx = 0; tx < bw; tx++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = ty + dy;
        if (yy < 0 || yy >= bh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = tx + dx;
          if (xx >= 0 && xx < bw && tile[yy * bw + xx] > m) m = tile[yy * bw + xx];
        }
      }
      paper[ty * bw + tx] = Math.max(m, 64);
    }
  }
  const out = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let y = 0; y < h; y++) {
    // Bilinear blend between tile centres.
    const fy = Math.min(bh - 1, Math.max(0, (y - B / 2) / B));
    const y0 = Math.floor(fy);
    const y1 = Math.min(bh - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x - B / 2) / B));
      const x0 = Math.floor(fx);
      const x1 = Math.min(bw - 1, x0 + 1);
      const wx = fx - x0;
      const top = paper[y0 * bw + x0] * (1 - wx) + paper[y0 * bw + x1] * wx;
      const bottom = paper[y1 * bw + x0] * (1 - wx) + paper[y1 * bw + x1] * wx;
      const p = top * (1 - wy) + bottom * wy;
      const v = Math.min(255, Math.round((data[y * w + x] * 255) / p));
      out[y * w + x] = v;
      hist[v]++;
    }
  }
  return { image: { width: w, height: h, data: out }, threshold: Math.min(200, Math.max(110, otsu(hist, w * h))) };
}

function otsu(hist: Uint32Array, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** A lighter cut than the ink threshold, which keeps hairlines that print pale on a scan. */
export function faintThreshold(threshold: number): number {
  return Math.round(threshold + (255 - threshold) * 0.5);
}

/** 1 where the evened-out image is darker than the threshold. */
export function inkOf(image: Raster, threshold: number): Raster {
  const data = new Uint8Array(image.data.length);
  for (let i = 0; i < data.length; i++) data[i] = image.data[i] < threshold ? 1 : 0;
  return { width: image.width, height: image.height, data };
}

/**
 * How far the page content is turned, in radians: horizontal lines of the page run along
 * y = y0 + x·tan(angle). Found by turning a projection of the ink until text rows and ruled
 * lines line up most sharply. Searches ±4 degrees.
 */
export function estimateSkew(ink: Raster): number {
  const score = (pts: Int32Array, n: number, rows: number, angle: number, buf: Uint32Array) => {
    buf.fill(0);
    const t = Math.tan(angle);
    const offset = rows;
    for (let i = 0; i < n; i += 2) {
      const r = Math.round(pts[i + 1] - pts[i] * t) + offset;
      if (r >= 0 && r < buf.length) buf[r]++;
    }
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return s;
  };
  const sample = (step: number) => {
    const { width: w, height: h, data } = ink;
    const sw = Math.ceil(w / step);
    const sh = Math.ceil(h / step);
    const seen = new Uint8Array(sw * sh);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const srow = ((y / step) | 0) * sw;
      for (let x = 0; x < w; x++) if (data[row + x]) seen[srow + ((x / step) | 0)] = 1;
    }
    let n = 0;
    for (let i = 0; i < seen.length; i++) n += seen[i];
    const pts = new Int32Array(n * 2);
    let k = 0;
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (seen[y * sw + x]) (pts[k++] = x), (pts[k++] = y);
    return { pts, n: k, rows: sh, buf: new Uint32Array(sh * 3) };
  };
  const deg = Math.PI / 180;
  const coarse = sample(4);
  if (coarse.n < 200) return 0;
  let best = 0;
  let bestScore = -1;
  // Steps are counted from zero so a straight page scores exactly 0 rather than a rounding error.
  for (let k = -20; k <= 20; k++) {
    const s = score(coarse.pts, coarse.n, coarse.rows, k * 0.2 * deg, coarse.buf);
    if (s > bestScore) (bestScore = s), (best = k * 0.2);
  }
  const fine = sample(2);
  const centre = best;
  bestScore = -1;
  for (let k = -12; k <= 12; k++) {
    const a = centre + k * 0.02;
    const s = score(fine.pts, fine.n, fine.rows, a * deg, fine.buf);
    // Ties go to the smaller turn.
    if (s > bestScore || (s === bestScore && Math.abs(a) < Math.abs(best))) (bestScore = s), (best = a);
  }
  return Math.abs(best) < 1e-9 ? 0 : best * deg;
}

/** Long solid runs of ink in each row, grouped into strokes. Works on rows; columns are handled by transposing. */
function strokes(ink: Raster, minLen: number, maxThick: number): PixelLine[] {
  const { width: w, height: h, data } = ink;
  interface Band { top: number; bottom: number; from: number; to: number; lastFrom: number; lastTo: number }
  const done: Band[] = [];
  let active: Band[] = [];
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const runs: number[] = [];
    let x = 0;
    while (x < w) {
      if (!data[row + x]) {
        x++;
        continue;
      }
      const start = x;
      let last = x;
      let filled = 0;
      let gap = 0;
      while (x < w) {
        if (data[row + x]) {
          last = x;
          filled++;
          gap = 0;
        } else if (++gap > 2) break;
        x++;
      }
      const len = last - start + 1;
      if (len >= minLen && filled >= len * 0.9) runs.push(start, last);
    }
    const next: Band[] = [];
    for (const band of active) {
      if (band.bottom >= y - 2) next.push(band);
      else done.push(band);
    }
    active = next;
    for (let i = 0; i < runs.length; i += 2) {
      const from = runs[i];
      const to = runs[i + 1];
      const band = active.find((b) => {
        // A pale edge row can break into several runs; those join the band of the row they continue.
        if (b.bottom === y) return from <= b.lastTo + 6 && to >= b.lastFrom - 6 && b.top < y;
        const overlap = Math.min(b.lastTo, to) - Math.max(b.lastFrom, from);
        return overlap >= 0.5 * Math.min(b.lastTo - b.lastFrom, to - from);
      });
      if (band) {
        if (band.bottom === y) {
          band.lastFrom = Math.min(band.lastFrom, from);
          band.lastTo = Math.max(band.lastTo, to);
        } else {
          band.lastFrom = from;
          band.lastTo = to;
        }
        band.bottom = y;
        band.from = Math.min(band.from, from);
        band.to = Math.max(band.to, to);
      } else active.push({ top: y, bottom: y, from, to, lastFrom: from, lastTo: to });
    }
  }
  done.push(...active);
  /** Share of ink in row y between the band's ends. */
  const density = (y: number, from: number, to: number) => {
    if (y < 0 || y >= h) return 0;
    let c = 0;
    for (let x = from; x <= to; x++) c += data[y * w + x];
    return c / (to - from + 1);
  };
  const lines: PixelLine[] = [];
  for (const b of done) {
    const t = b.bottom - b.top + 1;
    // A rule has paper along at least one side; a row cut through blurred bold text has ink on both.
    if (t <= maxThick && Math.min(density(b.top - 2, b.from, b.to), density(b.bottom + 2, b.from, b.to)) > 0.3) continue;
    if (t <= maxThick) lines.push({ at: (b.top + b.bottom + 1) / 2, from: b.from, to: b.to + 1, t });
    else if (t <= maxThick * 15) {
      // A filled bar: its two long edges, as the vector reader does for filled rectangles.
      lines.push({ at: b.top + 0.5, from: b.from, to: b.to + 1, t: 1 }, { at: b.bottom + 0.5, from: b.from, to: b.to + 1, t: 1 });
    }
  }
  // A faint or uneven line can break into pieces; the longest piece absorbs the ones that continue it.
  lines.sort((a, b) => b.to - b.from - (a.to - a.from));
  const merged: PixelLine[] = [];
  for (const l of lines) {
    const prev = merged.find((m) => Math.abs(m.at - l.at) <= Math.max(2, (m.t + l.t) / 2 + 2) && l.from <= m.to + 6 && l.to >= m.from - 6);
    if (prev) {
      const total = prev.to - prev.from + (l.to - l.from);
      prev.at = (prev.at * (prev.to - prev.from) + l.at * (l.to - l.from)) / total;
      prev.from = Math.min(prev.from, l.from);
      prev.to = Math.max(prev.to, l.to);
      prev.t = Math.max(prev.t, l.t);
    } else merged.push({ ...l });
  }
  return merged.sort((a, b) => a.at - b.at || a.from - b.from);
}

function transpose(r: Raster): Raster {
  const { width: w, height: h, data } = r;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) out[x * h + y] = data[row + x];
  }
  return { width: h, height: w, data: out };
}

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
 * Finds ruled lines and small squares on a deskewed ink image, and erases them (plus dust) from
 * the image in place so text recognition sees only the words.
 * `scale` is pixels per point; thresholds are set in points so any render resolution works.
 * `faint` is the same page cut at a lighter threshold (see faintThreshold), used to confirm boxes.
 */
export function findRules(ink: Raster, scale: number, faint: Raster = ink): PixelRules {
  const maxThick = Math.max(2, Math.round(3 * scale));
  const h = strokes(ink, Math.round(18 * scale), maxThick);
  const columns = strokes(transpose(ink), Math.round(12 * scale), maxThick);
  // Short upright strokes are usually letters; a rule is long or meets a horizontal line.
  const tol = 3 * scale;
  const v = columns.filter(
    (c) =>
      c.to - c.from >= 30 * scale ||
      h.some((l) => c.at >= l.from - tol && c.at <= l.to + tol && l.at >= c.from - tol && l.at <= c.to + tol),
  );
  const { width: w, data } = ink;
  const erase = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.max(0, y0); y <= Math.min(ink.height - 1, y1); y++) data.fill(0, y * w + Math.max(0, x0), y * w + Math.min(w - 1, x1) + 1);
  };
  for (const l of h) erase(l.from, Math.floor(l.at - l.t / 2) - 1, l.to, Math.ceil(l.at + l.t / 2) + 1);
  for (const l of v) erase(Math.floor(l.at - l.t / 2) - 1, l.from, Math.ceil(l.at + l.t / 2) + 1, l.to);

  const boxes: PixelRules['boxes'] = [];
  const lo = 4 * scale;
  const hi = 15 * scale;
  for (const b of blobs(ink)) {
    const bw = b.x1 - b.x0 + 1;
    const bh = b.y1 - b.y0 + 1;
    if (b.count <= 3 && bw <= 3 && bh <= 3) {
      for (let i = 0; i < b.runs.length; i += 3) data.fill(0, b.runs[i] * w + b.runs[i + 1], b.runs[i] * w + b.runs[i + 2] + 1);
      continue;
    }
    if (bw < lo || bh < lo || bw > hi || bh > hi || Math.abs(bw - bh) > Math.max(2.5 * scale, 0.2 * Math.max(bw, bh))) continue;
    if (!isBox(ink, faint, b)) continue;
    boxes.push({ x: b.x0, y: b.y0, w: bw, h: bh });
    erase(b.x0, b.y0, b.x1, b.y1);
  }
  return { h, v, boxes };
}

/** Writes a grayscale image as binary PGM, a format the text recogniser reads without decoding cost. */
export function toPgm(image: Raster): Uint8Array {
  const header = new TextEncoder().encode(`P5\n${image.width} ${image.height}\n255\n`);
  const out = new Uint8Array(header.length + image.data.length);
  out.set(header);
  out.set(image.data, header.length);
  return out;
}

/**
 * The picture handed to text recognition: evened-out gray on and right next to the ink that remains
 * after the lines were erased, plain white everywhere else. Keeping the soft edges of letters helps
 * recognition; whitening the rest drops paper texture and the ghosts of erased lines.
 */
export function textImage(flat: Raster, ink: Raster): Raster {
  const { width: w, height: h } = flat;
  const src = ink.data;
  const data = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const near = src[i] || (x > 0 && src[i - 1]) || (x < w - 1 && src[i + 1]) || (y > 0 && src[i - w]) || (y < h - 1 && src[i + w]);
      if (near) data[i] = flat.data[i];
    }
  }
  return { width: w, height: h, data };
}
