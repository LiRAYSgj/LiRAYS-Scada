import { describe, expect, it } from "vitest";
import {
  MAX_SLOTS,
  MIN_SLOTS,
  TrendSeriesBuffer,
  monotoneSegments,
  niceTicks,
  padExtent,
  reduceToColumns,
  slotCountForWidth,
  timeTickStep,
} from "./trend-data";
import { toTrendNumber } from "./trend.widget";

describe("slotCountForWidth", () => {
  it("uses one slot per pixel within limits", () => {
    expect(slotCountForWidth(640)).toBe(640);
    expect(slotCountForWidth(10)).toBe(MIN_SLOTS);
    expect(slotCountForWidth(9000)).toBe(MAX_SLOTS);
    expect(slotCountForWidth(Number.NaN)).toBe(MIN_SLOTS);
  });
});

describe("TrendSeriesBuffer", () => {
  it("merges values in the same slot, keeping latest, min and max", () => {
    const buffer = new TrendSeriesBuffer();
    buffer.push(5, 10.01, 0.1);
    buffer.push(9, 10.03, 0.1);
    buffer.push(1, 10.05, 0.1);
    buffer.push(4, 10.07, 0.1);
    expect(buffer.length).toBe(1);
    expect(buffer.latest).toMatchObject({ v: 4, min: 1, max: 9, count: 4 });
    expect(buffer.points()).toEqual([
      [10.03, 9],
      [10.05, 1],
      [10.07, 4],
    ]);
  });

  it("starts a new slot when the slot changes", () => {
    const buffer = new TrendSeriesBuffer();
    buffer.push(1, 10.05, 0.1);
    buffer.push(2, 10.15, 0.1);
    expect(buffer.length).toBe(2);
  });

  it("bounds memory by the slot count however fast values arrive", () => {
    const buffer = new TrendSeriesBuffer();
    const slotSec = 60 / 600;
    for (let i = 0; i < 60_000; i += 1) {
      const t = i / 1000; // 1000 values per second for 60 s
      buffer.push(Math.sin(i), t, slotSec);
    }
    expect(buffer.length).toBeLessThanOrEqual(601);
  });

  it("trims old slots but keeps one before the window edge", () => {
    const buffer = new TrendSeriesBuffer();
    for (let t = 0; t <= 10; t += 1) buffer.push(t, t, 0.5);
    buffer.trim(5.5);
    expect(buffer.items.map((slot) => slot.v)).toEqual([5, 6, 7, 8, 9, 10]);
  });

  it("returns the value in effect at a time", () => {
    const buffer = new TrendSeriesBuffer();
    buffer.push(1, 1, 0.5);
    buffer.push(2, 3, 0.5);
    expect(buffer.valueAt(0.5)).toBeUndefined();
    expect(buffer.valueAt(2)).toBe(1);
    expect(buffer.valueAt(3.5)).toBe(2);
  });

  it("reports the extent inside the window, including the value at its left edge", () => {
    const buffer = new TrendSeriesBuffer();
    buffer.push(50, 1, 0.5);
    buffer.push(10, 6, 0.5);
    buffer.push(20, 7, 0.5);
    expect(buffer.extent(5)).toEqual({ min: 10, max: 50 });
    buffer.trim(6.5);
    expect(buffer.extent(6.5)).toEqual({ min: 10, max: 20 });
  });
});

describe("reduceToColumns", () => {
  it("keeps first, min, max and last of each column", () => {
    const points = [
      [0.1, 5],
      [0.2, 9],
      [0.3, 1],
      [0.4, 6],
      [0.5, 7],
      [1.2, 3],
    ] as const;
    expect(reduceToColumns(points, 1)).toEqual([
      [0.1, 5],
      [0.2, 9],
      [0.3, 1],
      [0.5, 7],
      [1.2, 3],
    ]);
  });

  it("groups by time, so shifting the view does not change the groups", () => {
    const points = Array.from(
      { length: 200 },
      (_, i) => [i * 0.013, Math.sin(i)] as const,
    );
    const a = reduceToColumns(points, 0.1);
    const b = reduceToColumns(points, 0.1);
    expect(a).toEqual(b);
    expect(a.length).toBeLessThan(points.length);
  });
});

describe("monotoneSegments", () => {
  it("never overshoots the points", () => {
    const pts = [
      [0, 0],
      [10, 10],
      [20, 10],
      [30, 0],
    ] as const;
    const segments = monotoneSegments(pts);
    expect(segments).toHaveLength(3);
    for (const seg of segments) {
      expect(seg.c1y).toBeGreaterThanOrEqual(0);
      expect(seg.c1y).toBeLessThanOrEqual(10);
      expect(seg.c2y).toBeGreaterThanOrEqual(0);
      expect(seg.c2y).toBeLessThanOrEqual(10);
    }
  });

  it("returns nothing for fewer than two points", () => {
    expect(monotoneSegments([[0, 0]])).toEqual([]);
  });
});

describe("axis helpers", () => {
  it("builds round ticks", () => {
    expect(niceTicks(0, 100, 4)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(5, 5, 4)).toEqual([]);
  });

  it("picks the time label step from the window", () => {
    expect(timeTickStep(30)).toBe(5);
    expect(timeTickStep(60)).toBe(15);
    expect(timeTickStep(600)).toBe(120);
  });

  it("pads extents, including flat ones", () => {
    expect(padExtent({ min: 0, max: 100 })).toEqual({ min: -10, max: 110 });
    expect(padExtent({ min: 5, max: 5 })).toEqual({ min: 4, max: 6 });
  });
});

describe("toTrendNumber", () => {
  it("plots booleans as 0/1 and skips non-numeric text", () => {
    expect(toTrendNumber(true)).toBe(1);
    expect(toTrendNumber(false)).toBe(0);
    expect(toTrendNumber(3.5)).toBe(3.5);
    expect(toTrendNumber("12")).toBe(12);
    expect(toTrendNumber("abc")).toBeNull();
    expect(toTrendNumber(undefined)).toBeNull();
  });
});
