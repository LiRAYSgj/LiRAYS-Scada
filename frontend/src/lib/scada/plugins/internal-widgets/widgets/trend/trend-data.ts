/**
 * Pure data helpers for the trend widget: the in-browser slot buffer, the
 * per-pixel reduction used for drawing, the monotone curve and axis ticks.
 * Kept free of DOM access so they can be unit tested.
 */

/** A drawable point: time in seconds and value. */
export type TrendPoint = readonly [t: number, v: number];

/** One time slot of a series; values arriving in the same slot are merged. */
export interface TrendSlot {
  /** Start of the slot's first value, used to find the slot index. */
  t0: number;
  /** Time and value of the latest value in the slot. */
  t: number;
  v: number;
  min: number;
  minT: number;
  max: number;
  maxT: number;
  /** Values merged into this slot. */
  count: number;
}

export const MIN_SLOTS = 100;
export const MAX_SLOTS = 2000;

/** Slots for a chart `widthPx` wide: one per pixel, clamped to a safe range. */
export function slotCountForWidth(widthPx: number): number {
  if (!Number.isFinite(widthPx)) return MIN_SLOTS;
  return Math.max(MIN_SLOTS, Math.min(MAX_SLOTS, Math.round(widthPx)));
}

/**
 * Values of one variable over a time window. The window is split into equal
 * slots; a value that lands in the same slot as the previous one updates that
 * slot (latest, min and max) instead of adding a point, so memory is bounded
 * by the slot count however fast the variable changes, and spikes are kept.
 */
export class TrendSeriesBuffer {
  private slots: TrendSlot[] = [];

  get length(): number {
    return this.slots.length;
  }

  /** Slots oldest first. Do not mutate. */
  get items(): readonly TrendSlot[] {
    return this.slots;
  }

  get latest(): TrendSlot | undefined {
    return this.slots[this.slots.length - 1];
  }

  clear(): void {
    this.slots = [];
  }

  push(value: number, t: number, slotSec: number): void {
    const last = this.slots[this.slots.length - 1];
    if (
      last &&
      slotSec > 0 &&
      Math.floor(last.t0 / slotSec) === Math.floor(t / slotSec)
    ) {
      last.t = t;
      last.v = value;
      last.count += 1;
      if (value < last.min) {
        last.min = value;
        last.minT = t;
      }
      if (value > last.max) {
        last.max = value;
        last.maxT = t;
      }
      return;
    }
    this.slots.push({
      t0: t,
      t,
      v: value,
      min: value,
      minT: t,
      max: value,
      maxT: t,
      count: 1,
    });
  }

  /**
   * Drops slots older than `left`, keeping the last one before it so the line
   * still enters the chart from its left edge.
   */
  trim(left: number): void {
    let drop = 0;
    while (drop + 1 < this.slots.length && this.slots[drop + 1].t <= left) {
      drop += 1;
    }
    if (drop > 0) this.slots.splice(0, drop);
  }

  /** Value in effect at time `t` (the latest value received at or before it). */
  valueAt(t: number): number | undefined {
    let value: number | undefined;
    for (const slot of this.slots) {
      if (slot.t > t) break;
      value = slot.v;
    }
    return value;
  }

  /** Lowest and highest value of the slots that end at or after `left`. */
  extent(left: number): { min: number; max: number } | null {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const slot of this.slots) {
      if (slot.t < left) continue;
      if (slot.min < min) min = slot.min;
      if (slot.max > max) max = slot.max;
    }
    // The slot kept before the window still sets the value at the left edge.
    const first = this.slots[0];
    if (first && first.t < left) {
      if (first.v < min) min = first.v;
      if (first.v > max) max = first.v;
    }
    return Number.isFinite(min) ? { min, max } : null;
  }

  /** Points of every slot in time order: latest, plus min and max when merged. */
  points(): TrendPoint[] {
    const out: TrendPoint[] = [];
    for (const slot of this.slots) {
      const own: TrendPoint[] = [[slot.t, slot.v]];
      if (slot.count > 1) {
        if (slot.minT !== slot.t) own.push([slot.minT, slot.min]);
        if (slot.maxT !== slot.t && slot.maxT !== slot.minT) {
          own.push([slot.maxT, slot.max]);
        }
        own.sort((a, b) => a[0] - b[0]);
      }
      out.push(...own);
    }
    return out;
  }
}

/**
 * Reduces points to at most four per column of `columnSec` seconds (first,
 * min, max and last), which is visually lossless when a column is one pixel.
 * Columns are aligned to time, not to the screen, so a point keeps its column
 * while the chart scrolls and the line does not jitter.
 */
export function reduceToColumns(
  points: readonly TrendPoint[],
  columnSec: number,
): TrendPoint[] {
  if (!(columnSec > 0)) return [...points];
  const out: TrendPoint[] = [];
  let column: number | null = null;
  let group: TrendPoint[] = [];
  const flush = () => {
    if (group.length === 0) return;
    let min = group[0];
    let max = group[0];
    for (const point of group) {
      if (point[1] < min[1]) min = point;
      if (point[1] > max[1]) max = point;
    }
    const keep = [...new Set([group[0], min, max, group[group.length - 1]])];
    keep.sort((a, b) => a[0] - b[0]);
    out.push(...keep);
    group = [];
  };
  for (const point of points) {
    const next = Math.floor(point[0] / columnSec);
    if (next !== column) {
      flush();
      column = next;
    }
    group.push(point);
  }
  flush();
  return out;
}

/** Cubic segment from the previous point to (x, y). */
export interface CurveSegment {
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  x: number;
  y: number;
}

/**
 * Monotone cubic interpolation (Fritsch-Carlson) through screen points sorted
 * by x. The curve never overshoots the points, so smoothing does not invent
 * peaks or dips that the data does not have.
 */
export function monotoneSegments(
  points: readonly (readonly [number, number])[],
): CurveSegment[] {
  const n = points.length;
  if (n < 2) return [];
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = points[i + 1][0] - points[i][0];
    slope[i] = dx[i] > 0 ? (points[i + 1][1] - points[i][1]) / dx[i] : 0;
  }
  const tangent: number[] = [slope[0]];
  for (let i = 1; i < n - 1; i += 1) {
    if (slope[i - 1] * slope[i] <= 0 || dx[i - 1] <= 0 || dx[i] <= 0) {
      tangent[i] = 0;
    } else {
      tangent[i] =
        (3 * (dx[i - 1] + dx[i])) /
        ((2 * dx[i] + dx[i - 1]) / slope[i - 1] +
          (dx[i] + 2 * dx[i - 1]) / slope[i]);
    }
  }
  tangent[n - 1] = slope[n - 2];
  const segments: CurveSegment[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i] / 3;
    segments.push({
      c1x: points[i][0] + h,
      c1y: points[i][1] + tangent[i] * h,
      c2x: points[i + 1][0] - h,
      c2y: points[i + 1][1] - tangent[i + 1] * h,
      x: points[i + 1][0],
      y: points[i + 1][1],
    });
  }
  return segments;
}

/** Round axis ticks inside [lo, hi], roughly `count` of them. */
export function niceTicks(lo: number, hi: number, count: number): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo || count < 1) {
    return [];
  }
  const raw = (hi - lo) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const ratio = raw / magnitude;
  const step =
    (ratio < 1.5 ? 1 : ratio < 3 ? 2 : ratio < 7 ? 5 : 10) * magnitude;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    ticks.push(Number(v.toFixed(10)));
  }
  return ticks;
}

/** Seconds between labels on the time axis for a window of `windowSec`. */
export function timeTickStep(windowSec: number): number {
  if (windowSec <= 30) return 5;
  if (windowSec <= 60) return 15;
  if (windowSec <= 180) return 30;
  if (windowSec <= 300) return 60;
  return 120;
}

/** Adds a margin to a value extent so lines do not touch the chart edges. */
export function padExtent(
  extent: { min: number; max: number },
  ratio = 0.1,
): { min: number; max: number } {
  if (extent.max - extent.min < 1e-9) {
    const pad = Math.max(1, Math.abs(extent.min) * 0.1);
    return { min: extent.min - pad, max: extent.max + pad };
  }
  const pad = (extent.max - extent.min) * ratio;
  return { min: extent.min - pad, max: extent.max + pad };
}
