import { describe, expect, it } from "vitest";
import { Position } from "@xyflow/system";
import {
  applyRouteAdjustments,
  clampSegmentDelta,
  getDefaultRoutePoints,
  getDraggableSegments,
  getRouteSignature,
  isRouteClear,
  moveRouteSegment,
  parseStepPathPoints,
  resolveRoutePoints,
  routePointsToPath,
  simplifyRoute,
  withRouteAdjustment,
  type RouteEndpoints,
} from "./connector-route";

const rightToLeft: RouteEndpoints = {
  sourceX: 100,
  sourceY: 50,
  sourcePosition: Position.Right,
  targetX: 300,
  targetY: 150,
  targetPosition: Position.Left,
};

describe("connector route", () => {
  it("parses radius-0 smooth step paths into corner points", () => {
    expect(parseStepPathPoints("M0 0L 10,0Q 10,0 10,0L10 20")).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 20 },
    ]);
  });

  it("keeps the stub ends when simplifying", () => {
    const points = simplifyRoute([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 40 },
      { x: 80, y: 40 },
      { x: 100, y: 40 },
    ]);
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 40 },
      { x: 80, y: 40 },
      { x: 100, y: 40 },
    ]);
  });

  it("builds the default right-to-left route with a draggable middle", () => {
    const points = getDefaultRoutePoints(rightToLeft);
    expect(points[0]).toEqual({ x: 100, y: 50 });
    expect(points[points.length - 1]).toEqual({ x: 300, y: 150 });
    expect(getDraggableSegments(points).length).toBeGreaterThan(0);
  });

  it("moves the middle segment and stretches its neighbours", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 100 },
      { x: 180, y: 100 },
      { x: 200, y: 100 },
    ];
    // Segment 2 is the vertical one at x=60.
    const moved = moveRouteSegment(points, 2, 30);
    expect(moved).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 90, y: 0 },
      { x: 90, y: 100 },
      { x: 180, y: 100 },
      { x: 200, y: 100 },
    ]);
  });

  it("inserts a jog when a segment next to a stub moves", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 100 },
      { x: 180, y: 100 },
      { x: 200, y: 100 },
    ];
    const moved = moveRouteSegment(points, 1, -40);
    expect(moved.slice(0, 4)).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: -40 },
      { x: 60, y: -40 },
    ]);
    // Every segment stays orthogonal.
    moved.slice(1).forEach((point, index) => {
      const previous = moved[index];
      expect(point.x === previous.x || point.y === previous.y).toBe(true);
    });
  });

  it("does not let a segment run through the source widget", () => {
    const points = [
      { x: 100, y: 50 },
      { x: 120, y: 50 },
      { x: 200, y: 50 },
      { x: 200, y: 150 },
      { x: 280, y: 150 },
      { x: 300, y: 150 },
    ];
    const source = { x: 0, y: 0, width: 100, height: 100 };
    const target = { x: 300, y: 100, width: 100, height: 100 };
    expect(isRouteClear(points, [source, target])).toBe(true);
    const clamped = clampSegmentDelta(points, 2, -150, [source, target]);
    expect(clamped).toBeGreaterThan(-150);
    expect(
      isRouteClear(moveRouteSegment(points, 2, clamped), [source, target]),
    ).toBe(true);
  });

  it("does not let a segment turn back over a handle stub", () => {
    const points = [
      { x: 100, y: 50 },
      { x: 120, y: 50 },
      { x: 120, y: -100 },
      { x: 200, y: -100 },
      { x: 200, y: 150 },
      { x: 280, y: 150 },
      { x: 300, y: 150 },
    ];
    const source = { x: 0, y: 0, width: 100, height: 100 };
    const target = { x: 300, y: 100, width: 100, height: 100 };
    const clamped = clampSegmentDelta(points, 1, -60, [source, target]);
    expect(clamped).toBe(0);
    expect(
      isRouteClear(moveRouteSegment(points, 1, 30), [source, target]),
    ).toBe(true);
  });

  it("replays stored adjustments only while the route keeps its shape", () => {
    const base = resolveRoutePoints(rightToLeft, null);
    const segment = getDraggableSegments(base.points)[0];
    const route = withRouteAdjustment(null, base.signature, {
      segment,
      delta: 25,
    });
    const adjusted = resolveRoutePoints(rightToLeft, route);
    expect(adjusted.route).not.toBeNull();
    expect(adjusted.points).toEqual(
      applyRouteAdjustments(base.points, route!.adjustments),
    );

    const other = resolveRoutePoints(
      { ...rightToLeft, targetPosition: Position.Top },
      route,
    );
    expect(other.route).toBeNull();
    expect(other.signature).not.toBe(base.signature);
    expect(
      getRouteSignature(other.points, {
        sourcePosition: Position.Right,
        targetPosition: Position.Top,
      }),
    ).toBe(other.signature);
  });

  it("draws rounded corners when a radius is given", () => {
    const path = routePointsToPath(
      [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 50 },
      ],
      10,
    );
    expect(path).toBe("M0 0 L40 0 Q50 0 50 10 L50 50");
  });
});
