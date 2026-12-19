/**
 * Pressure-sensitive ink. A stylus stroke stores one pressure (0–1) per point; how hard the pen
 * pressed sets the width there. A stroke whose width varies is drawn as a filled outline: the
 * stroke's corners are rounded into short pieces, each piece is the quadrilateral tangent to the round pen
 * at both of its ends, and the joints are filled by a disc (sharp turns and both ends) or by a
 * quadrilateral inside it (gentle turns). Together they trace the swept round pen (smooth, never
 * beaded). Every piece winds the same way, so one nonzero fill paints their union.
 *
 * The same outline feeds the screen (SVG path, canvas Path2D) and the PDF export, so the
 * download matches what was drawn. Strokes without pressure (mouse, finger, documents saved
 * before pressure was recorded) keep their plain constant-width line.
 */
import type { PenItem } from './types';

/** Thinnest and thickest a pressed stroke gets, as multiples of the stroke's base width. */
export const PRESS_MIN = 0.3;
export const PRESS_MAX = 1.7;
/** Lifts light pressure: Apple Pencil handwriting mostly sits between 0.15 and 0.4. */
const PRESS_CURVE = 0.6;
/** Joints that turn more than this (radians) get a whole disc; gentler ones a quad inside it (see inkOutline). */
const JOIN_ANGLE = 0.3;
const COS_JOIN = Math.cos(JOIN_ANGLE);
/** How far from each point, in page units, a pen stroke's corners are rounded (see smoothStroke). */
export const PAGE_ROUND = 2;
/** Joints whose sides turn less than this need nothing between their quads. */
const COS_STRAIGHT = Math.cos(0.005);

/** Width multiplier for a pen pressure. */
export function pressFactor(pressure: number): number {
  const p = Math.min(1, Math.max(0, Number.isFinite(pressure) ? pressure : 0.5));
  return PRESS_MIN + (PRESS_MAX - PRESS_MIN) * p ** PRESS_CURVE;
}

/** Pressures of one stroke, or null when it has none (or they do not line up with its points). */
export function strokePressure(item: Pick<PenItem, 'strokes' | 'pressure'>, index: number): number[] | null {
  const p = item.pressure?.[index];
  const points = item.strokes[index];
  return p && points && p.length > 0 && p.length * 2 === points.length ? p : null;
}

/** True when at least one stroke of the drawing varies with pressure. */
export function hasPressure(item: Pick<PenItem, 'strokes' | 'pressure'>): boolean {
  return item.strokes.some((_, i) => strokePressure(item, i) !== null);
}

/** Farthest the ink reaches from the centre line, in page units. */
export function penReach(item: Pick<PenItem, 'strokes' | 'pressure' | 'width'>): number {
  return (item.width / 2) * (hasPressure(item) ? PRESS_MAX : 1);
}

/** Half-widths along a stroke: `width` scaled by pressure, or constant when there is none. */
export function strokeRadii(width: number, pointCount: number, pressure: number[] | null): number[] {
  return Array.from({ length: pointCount }, (_, i) => (pressure ? width * pressFactor(pressure[i]) : width) / 2);
}

export type InkShape = { type: 'disc'; x: number; y: number; r: number } | { type: 'quad'; pts: [number, number, number, number, number, number, number, number] };

/** Most one piece of a rounded corner may turn, in radians. */
const PIECE_TURN = 0.1;
/** Largest gap, in stroke units, between a corner's width curve and a straight ramp before it is cut finer. */
const RADIUS_TOL = 0.02;

/** Where to cut the corner curve E→X (control C): evenly by the direction it faces, and finer where the width bends. */
function cornerCuts(ex: number, ey: number, cx: number, cy: number, xx: number, xy: number, re: number, rc: number, rx: number): number[] {
  const ax = cx - ex, ay = cy - ey, bx = xx - cx, by = xy - cy;
  const cuts: number[] = [];
  const turn = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
  const byTurn = Math.ceil(Math.abs(turn) / PIECE_TURN);
  const start = Math.atan2(ay, ax);
  for (let k = 1; k < byTurn; k++) {
    // The curve faces direction d where (1 − t)·a + t·b is parallel to it.
    const angle = start + (turn * k) / byTurn;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const ca = ax * dy - ay * dx, cb = bx * dy - by * dx;
    if (Math.abs(ca - cb) > 1e-12) {
      const t = ca / (ca - cb);
      if (t > 0 && t < 1) cuts.push(t);
    }
  }
  const byRadius = Math.ceil(Math.abs(rc - (re + rx) / 2) / 2 / RADIUS_TOL);
  for (let k = 1; k < byRadius; k++) cuts.push(k / byRadius);
  return cuts.sort((a, b) => a - b).filter((t, i, all) => i === 0 || t - all[i - 1] > 1e-4);
}

/**
 * Smooths a stroke the way a pen moves: straight along each segment, and round at each inner
 * point, where a quadratic curve (the point as control) joins the segments within `round` of it,
 * tangent to both. Corners are cut into pieces that each turn a little; straight runs stay one
 * piece, which keeps the outline (and the exported PDF) small. Radii follow along. Each rounded
 * corner stays inside the triangle its point makes with its neighbours and within round/2 of the
 * point; both ends stay where they were drawn.
 */
export function smoothStroke(points: number[], radii: number[], round: number): { points: number[]; radii: number[] } {
  const n = points.length / 2;
  if (n < 3 || !(round > 0)) return { points: points.slice(), radii: radii.slice() };
  const outP: number[] = [points[0], points[1]];
  const outR: number[] = [radii[0]];
  const push = (x: number, y: number, r: number) => {
    const k = outP.length;
    if (Math.abs(outP[k - 2] - x) < 1e-9 && Math.abs(outP[k - 1] - y) < 1e-9) {
      outR[outR.length - 1] = r;
      return;
    }
    outP.push(x, y);
    outR.push(r);
  };
  for (let i = 1; i < n - 1; i++) {
    const px = points[i * 2 - 2], py = points[i * 2 - 1], cx = points[i * 2], cy = points[i * 2 + 1], nx = points[i * 2 + 2], ny = points[i * 2 + 3];
    const rc = radii[i];
    const lin = Math.hypot(cx - px, cy - py);
    const lout = Math.hypot(nx - cx, ny - cy);
    if (lin < 1e-9 || lout < 1e-9) {
      push(cx, cy, rc);
      continue;
    }
    const fin = Math.min(lin / 2, round) / lin;
    const fout = Math.min(lout / 2, round) / lout;
    const ex = cx + (px - cx) * fin, ey = cy + (py - cy) * fin, re = rc + (radii[i - 1] - rc) * fin;
    const xx = cx + (nx - cx) * fout, xy = cy + (ny - cy) * fout, rx = rc + (radii[i + 1] - rc) * fout;
    push(ex, ey, re);
    for (const t of cornerCuts(ex, ey, cx, cy, xx, xy, re, rc, rx)) {
      const u = 1 - t;
      push(u * u * ex + 2 * u * t * cx + t * t * xx, u * u * ey + 2 * u * t * cy + t * t * xy, u * u * re + 2 * u * t * rc + t * t * rx);
    }
    push(xx, xy, rx);
  }
  push(points[n * 2 - 2], points[n * 2 - 1], radii[n - 1]);
  return { points: outP, radii: outR };
}

/**
 * The filled outline of a stroke whose half-width at point i is `radii[i]`. Points are
 * [x0, y0, x1, y1, ...]; `round` > 0 first rounds its corners (see smoothStroke).
 * Quads and discs all wind positively in the coordinates given (y down: clockwise on screen).
 */
export function inkOutline(points: number[], radii: number[], round = 0): InkShape[] {
  const { points: pts, radii: rs } = smoothStroke(points, radii, round);
  const n = pts.length / 2;
  const shapes: InkShape[] = [];
  if (n === 0) return shapes;
  const disc = new Uint8Array(n);
  disc[0] = disc[n - 1] = 1;
  /** Unit normals of each segment's two tangent edges, or null where one disc holds the other. */
  const edges: ([number, number, number, number] | null)[] = [];
  for (let i = 0; i < n - 1; i++) {
    const ax = pts[i * 2], ay = pts[i * 2 + 1], bx = pts[i * 2 + 2], by = pts[i * 2 + 3];
    const ra = rs[i], rb = rs[i + 1];
    const d = Math.hypot(bx - ax, by - ay);
    if (d <= Math.abs(ra - rb) + 1e-9) {
      edges.push(null);
      disc[i] = disc[i + 1] = 1;
      continue;
    }
    const ux = (bx - ax) / d, uy = (by - ay) / d;
    // Edge normal n satisfies n·u = (ra − rb) / d, so the edge touches both discs.
    const s = (ra - rb) / d;
    const c = Math.sqrt(1 - s * s);
    const lx = ux * s - uy * c, ly = uy * s + ux * c;
    const rx = ux * s + uy * c, ry = uy * s - ux * c;
    edges.push([lx, ly, rx, ry]);
    shapes.push({ type: 'quad', pts: [ax + ra * rx, ay + ra * ry, bx + rb * rx, by + rb * ry, bx + rb * lx, by + rb * ly, ax + ra * lx, ay + ra * ly] });
  }
  for (let i = 1; i < n - 1; i++) {
    const a = edges[i - 1], b = edges[i];
    if (!a || !b) continue;
    const left = a[0] * b[0] + a[1] * b[1];
    const right = a[2] * b[2] + a[3] * b[3];
    if (left < COS_JOIN || right < COS_JOIN) {
      disc[i] = 1;
      continue;
    }
    if (left > COS_STRAIGHT && right > COS_STRAIGHT) continue;
    // A gentle joint: the two quads meet at different chords of the joint disc and leave a wedge
    // between them on the outer side. The quad through the four tangent points fills it, short of
    // an arc sliver under 1% of the radius. Corners sorted by angle wind positively, like the discs.
    const x = pts[i * 2], y = pts[i * 2 + 1], r = rs[i];
    const corners = [a[0], a[1], a[2], a[3], b[0], b[1], b[2], b[3]];
    const order = [0, 1, 2, 3].sort((j, k) => Math.atan2(corners[j * 2 + 1], corners[j * 2]) - Math.atan2(corners[k * 2 + 1], corners[k * 2]));
    const q = order.flatMap((j) => [x + r * corners[j * 2], y + r * corners[j * 2 + 1]]);
    shapes.push({ type: 'quad', pts: q as [number, number, number, number, number, number, number, number] });
  }
  for (let i = 0; i < n; i++) if (disc[i]) shapes.push({ type: 'disc', x: pts[i * 2], y: pts[i * 2 + 1], r: rs[i] });
  return shapes;
}

/** Outline of every pressure stroke of a drawing, in page coordinates. Plain strokes are left out. */
export function penOutline(item: PenItem): InkShape[] {
  const shapes: InkShape[] = [];
  item.strokes.forEach((s, i) => {
    const pressure = strokePressure(item, i);
    if (!pressure) return;
    const points = s.map((v, j) => v + (j % 2 ? item.y : item.x));
    shapes.push(...inkOutline(points, strokeRadii(item.width, s.length / 2, pressure), PAGE_ROUND));
  });
  return shapes;
}

/** Strokes without pressure, in page coordinates: drawn as a plain line of the item's width. */
export function plainStrokes(item: PenItem): number[][] {
  return item.strokes.filter((_, i) => !strokePressure(item, i)).map((s) => s.map((v, j) => v + (j % 2 ? item.y : item.x)));
}

/** Bézier magic number: control distance for a quarter circle. */
const KAPPA = 0.5522847498;

/** A disc as four cubic curves winding positively: start point, then [c1x, c1y, c2x, c2y, x, y] per quarter. */
export function discCurves(x: number, y: number, r: number): { start: [number, number]; curves: number[][] } {
  const k = KAPPA * r;
  return {
    start: [x + r, y],
    curves: [
      [x + r, y + k, x + k, y + r, x, y + r],
      [x - k, y + r, x - r, y + k, x - r, y],
      [x - r, y - k, x - k, y - r, x, y - r],
      [x + k, y - r, x + r, y - k, x + r, y],
    ],
  };
}

const fmt = (v: number) => String(Math.round(v * 1000) / 1000);

/** SVG path data for an outline; also usable as a canvas Path2D. Fill it with the nonzero rule. */
export function outlinePath(shapes: InkShape[]): string {
  let d = '';
  for (const s of shapes) {
    if (s.type === 'quad') {
      const p = s.pts;
      d += `M${fmt(p[0])} ${fmt(p[1])}L${fmt(p[2])} ${fmt(p[3])}L${fmt(p[4])} ${fmt(p[5])}L${fmt(p[6])} ${fmt(p[7])}Z`;
    } else {
      const r = fmt(s.r);
      // Two half turns in the positive direction (sweep flag 1).
      d += `M${fmt(s.x + s.r)} ${fmt(s.y)}A${r} ${r} 0 0 1 ${fmt(s.x - s.r)} ${fmt(s.y)}A${r} ${r} 0 0 1 ${fmt(s.x + s.r)} ${fmt(s.y)}Z`;
    }
  }
  return d;
}
