/**
 * The ruled lines of a scanned form, from its ink: long strokes along rows (and, transposed, along
 * columns), solid bars, and the short uprights that divide a row of comb cells between two lines.
 *
 * Split from raster.ts, which calls these. Pixel coordinates, y grows downward.
 */
import type { PixelLine, PixelRect, Raster } from './raster';

/** What one pass finds: ruled lines, and solid bars that are not lines but are erased all the same. */
export interface Strokes {
  lines: PixelLine[];
  bars: PixelRect[];
}

/**
 * Long solid runs of ink in each row, grouped into strokes. Works on rows; columns are handled by
 * transposing. A band up to `maxThick` thick is a line. A thicker one up to `barMax` is a solid bar,
 * which the PDF reader does not take for a line (a filled rectangle 2.5-6pt tall gives it nothing),
 * so it is only reported for erasing. Thicker still, its two long edges are lines, as the PDF reader
 * takes the edges of a filled rectangle.
 */
export function strokes(ink: Raster, minLen: number, maxThick: number, barMax: number): Strokes {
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
        // A long rule meeting the end of a short thick mark (a dark label box standing on it) is a
        // stroke of its own, not more rows of the mark.
        if (to - from > 2.5 * (b.lastTo - b.lastFrom)) return false;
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
  const bars: PixelRect[] = [];
  const stroke = wholeStrokes(done, maxThick);
  for (const [i, b] of done.entries()) {
    const t = b.bottom - b.top + 1;
    // A rule or bar has paper along at least one side; a row cut through blurred bold text has ink on both.
    // A rule printed thick in places and thin in others gives a band per part, and the thin part runs
    // between the thick ones, so its paper is looked for beside the whole stroke as well.
    const inked = (top: number, bottom: number) => Math.min(density(top - 2, b.from, b.to), density(bottom + 2, b.from, b.to)) > 0.3;
    if (t <= barMax && inked(b.top, b.bottom) && inked(stroke[i].top, stroke[i].bottom)) continue;
    if (t <= maxThick) lines.push({ at: (b.top + b.bottom + 1) / 2, from: b.from, to: b.to + 1, t });
    else if (t <= barMax) bars.push({ x: b.from, y: b.top, w: b.to - b.from + 1, h: t });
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
  return { lines: merged.sort((a, b) => a.at - b.at || a.from - b.from), bars };
}

/**
 * For each band, the rows of the whole stroke it is part of: bands lying side by side (along the
 * same stretch, at most two rows apart) joined, as long as together they are still no thicker than
 * a line. A band on its own is its own stroke.
 */
function wholeStrokes(bands: { top: number; bottom: number; from: number; to: number }[], maxThick: number): { top: number; bottom: number }[] {
  const parent = bands.map((_, i) => i);
  const find = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const order = bands.map((_, i) => i).sort((a, b) => bands[a].top - bands[b].top);
  for (let k = 0; k < order.length; k++) {
    const a = bands[order[k]];
    for (let m = k + 1; m < order.length && bands[order[m]].top <= a.bottom + 3; m++) {
      const b = bands[order[m]];
      const overlap = Math.min(a.to, b.to) - Math.max(a.from, b.from);
      if (overlap >= 0.5 * Math.min(a.to - a.from, b.to - b.from)) parent[find(order[m])] = find(order[k]);
    }
  }
  const span = new Map<number, { top: number; bottom: number }>();
  bands.forEach((b, i) => {
    const s = span.get(find(i));
    if (s) (s.top = Math.min(s.top, b.top)), (s.bottom = Math.max(s.bottom, b.bottom));
    else span.set(find(i), { top: b.top, bottom: b.bottom });
  });
  return bands.map((b, i) => {
    const s = span.get(find(i))!;
    return s.bottom - s.top + 1 <= maxThick ? s : b;
  });
}

/** The image turned about its diagonal, so columns can be read as rows. */
export function transpose(r: Raster): Raster {
  const { width: w, height: h, data } = r;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) out[x * h + y] = data[row + x];
  }
  return { width: h, height: w, data: out };
}

/**
 * Short uprights filling the whole space between two ruled lines, one above the other: the dividers
 * of a comb or table row too short for the column pass (under 12pt). A letter rarely fills a row from
 * line to line, and one that did would have ink beside its stem or paper between it and a rule; a
 * divider joins both rules and has paper on both sides.
 * Lines already found in `v` are not repeated.
 */
export function dividers(ink: Raster, h: PixelLine[], v: PixelLine[], scale: number, maxThick: number): PixelLine[] {
  const { width: w, data } = ink;
  const rows = [...h].sort((a, b) => a.at - b.at);
  const found: PixelLine[] = [];
  const lo = 3 * scale;
  const hi = 12.5 * scale;
  const clear = Math.max(2, Math.round(scale));
  for (let i = 0; i < rows.length; i++) {
    const top = rows[i];
    for (let j = i + 1; j < rows.length; j++) {
      const bottom = rows[j];
      const gap = bottom.at - top.at;
      if (gap < lo) continue;
      if (gap > hi) break;
      const x0 = Math.max(clear, Math.ceil(Math.max(top.from, bottom.from)) - clear);
      const x1 = Math.min(w - 1 - clear, Math.floor(Math.min(top.to, bottom.to)) + clear);
      const y0 = Math.ceil(top.at + top.t / 2 + 1);
      const y1 = Math.floor(bottom.at - bottom.t / 2 - 1);
      if (x1 - x0 < 4 * scale || y1 - y0 < 2) continue;
      const need = 0.9 * (y1 - y0 + 1);
      let start = -1;
      for (let x = x0; x <= x1 + 1; x++) {
        let full = false;
        // Inked down most of the space, and at both its ends: a divider joins the two rules, while a
        // tall letter standing between them leaves paper above or below it.
        if (x <= x1 && (data[y0 * w + x] || data[(y0 + 1) * w + x]) && (data[y1 * w + x] || data[(y1 - 1) * w + x])) {
          let c = 0;
          for (let y = y0; y <= y1; y++) c += data[y * w + x];
          full = c >= need;
        }
        if (full) {
          if (start < 0) start = x;
          continue;
        }
        if (start < 0) continue;
        const s0 = start;
        start = -1;
        const t = x - s0;
        const at = (s0 + x) / 2;
        // Paper on both sides, beyond the stroke, down most of its height: white letters cut out of a
        // dark label leave full columns between them, but with ink beside them.
        const side = (dx: number) => {
          const col = dx < 0 ? s0 - clear : x - 1 + clear;
          let c = 0;
          for (let y = y0; y <= y1; y++) c += data[y * w + col];
          return c > 0.3 * (y1 - y0 + 1);
        };
        if (t > maxThick || side(-1) || side(1)) continue;
        if (v.some((u) => Math.abs(u.at - at) <= Math.max(2, u.t) && u.from <= top.at + 2 && u.to >= bottom.at - 2)) continue;
        const same = found.find((u) => Math.abs(u.at - at) <= 2 && u.from <= bottom.at && u.to >= top.at);
        if (same) (same.from = Math.min(same.from, top.at)), (same.to = Math.max(same.to, bottom.at));
        else found.push({ at, from: top.at, to: bottom.at, t });
      }
    }
  }
  return found;
}
