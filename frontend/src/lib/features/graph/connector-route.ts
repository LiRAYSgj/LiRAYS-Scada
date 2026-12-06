import { getSmoothStepPath } from "@xyflow/system";
import type { Position } from "@xyflow/svelte";

/*
 * Orthogonal connector routes with user-draggable segments.
 *
 * The default route comes from Svelte Flow's smooth-step router, so a
 * connector that was never touched looks exactly as before. The user can drag
 * any segment that is not one of the two stubs attached to the handles; the
 * neighbouring segments stretch to follow. Drags are stored as a list of
 * adjustments (segment index + perpendicular delta) that are replayed on top
 * of the default route, so the shape follows the widgets when they move. When
 * the default route changes shape (different number of bends or directions)
 * the adjustments no longer apply and the default route is used.
 */

export interface RoutePoint {
  x: number;
  y: number;
}

export interface RouteRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ConnectorRouteAdjustment {
  segment: number;
  delta: number;
}

export interface ConnectorRoute {
  /** Shape of the default route the adjustments were made on. */
  signature: string;
  adjustments: ConnectorRouteAdjustment[];
}

export interface RouteEndpoints {
  sourceX: number;
  sourceY: number;
  sourcePosition: Position;
  targetX: number;
  targetY: number;
  targetPosition: Position;
}

/** Gap kept between a dragged segment and the source/target widgets. */
export const ROUTE_WIDGET_MARGIN = 8;
const MAX_ADJUSTMENTS = 64;
const EPSILON = 0.01;

function samePoint(a: RoutePoint, b: RoutePoint): boolean {
  return Math.abs(a.x - b.x) < EPSILON && Math.abs(a.y - b.y) < EPSILON;
}

function collinear(a: RoutePoint, b: RoutePoint, c: RoutePoint): boolean {
  return (
    (Math.abs(a.x - b.x) < EPSILON && Math.abs(b.x - c.x) < EPSILON) ||
    (Math.abs(a.y - b.y) < EPSILON && Math.abs(b.y - c.y) < EPSILON)
  );
}

/** Reads the corner points of a smooth-step path drawn with radius 0. */
export function parseStepPathPoints(path: string): RoutePoint[] {
  const numbers = (path.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
  const points: RoutePoint[] = [];
  for (let index = 0; index + 1 < numbers.length; index += 2) {
    const point = { x: numbers[index], y: numbers[index + 1] };
    if (points.length === 0 || !samePoint(points[points.length - 1], point)) {
      points.push(point);
    }
  }
  return points;
}

/**
 * Removes duplicate and collinear interior points. The two handle points and
 * the two stub ends next to them are always kept.
 */
export function simplifyRoute(points: RoutePoint[]): RoutePoint[] {
  const deduped: RoutePoint[] = [];
  for (const point of points) {
    if (
      deduped.length === 0 ||
      !samePoint(deduped[deduped.length - 1], point)
    ) {
      deduped.push(point);
    }
  }
  if (deduped.length <= 4) {
    return deduped;
  }

  const last = deduped.length - 1;
  const result: RoutePoint[] = [deduped[0], deduped[1]];
  for (let index = 2; index <= last - 2; index += 1) {
    const point = deduped[index];
    const previous = result[result.length - 1];
    if (samePoint(previous, point)) {
      continue;
    }
    const next = deduped[index + 1];
    if (result.length >= 2 && collinear(previous, point, next)) {
      continue;
    }
    result.push(point);
  }
  for (const point of [deduped[last - 1], deduped[last]]) {
    if (!samePoint(result[result.length - 1], point)) {
      result.push(point);
    }
  }
  return result;
}

export function getDefaultRoutePoints(endpoints: RouteEndpoints): RoutePoint[] {
  const [path] = getSmoothStepPath({ ...endpoints, borderRadius: 0 });
  return simplifyRoute(parseStepPathPoints(path));
}

export function isHorizontalSegment(a: RoutePoint, b: RoutePoint): boolean {
  return Math.abs(a.y - b.y) < EPSILON;
}

export function getRouteSignature(
  points: RoutePoint[],
  endpoints: Pick<RouteEndpoints, "sourcePosition" | "targetPosition">,
): string {
  const directions = points
    .slice(1)
    .map((point, index) =>
      isHorizontalSegment(points[index], point) ? "h" : "v",
    )
    .join("");
  return `${endpoints.sourcePosition}-${endpoints.targetPosition}-${directions}`;
}

/** Segments that can be dragged: everything except the two handle stubs. */
export function getDraggableSegments(points: RoutePoint[]): number[] {
  const segments: number[] = [];
  for (let index = 1; index <= points.length - 3; index += 1) {
    segments.push(index);
  }
  return segments;
}

/**
 * Moves one segment perpendicular to itself. Neighbouring segments stretch.
 * When the segment touches a stub end, a short perpendicular piece is
 * inserted so the stub stays attached to its handle.
 */
export function moveRouteSegment(
  points: RoutePoint[],
  segment: number,
  delta: number,
): RoutePoint[] {
  if (
    segment < 1 ||
    segment > points.length - 3 ||
    !Number.isFinite(delta) ||
    Math.abs(delta) < EPSILON
  ) {
    return points;
  }

  const a = points[segment];
  const b = points[segment + 1];
  const horizontal = isHorizontalSegment(a, b);
  const shift = (point: RoutePoint): RoutePoint =>
    horizontal
      ? { x: point.x, y: point.y + delta }
      : { x: point.x + delta, y: point.y };

  const before = points.slice(0, segment);
  const after = points.slice(segment + 2);
  const moved: RoutePoint[] = [];

  if (segment === 1) {
    moved.push(a);
  }
  moved.push(shift(a), shift(b));
  if (segment + 1 === points.length - 2) {
    moved.push(b);
  }

  return simplifyRoute([...before, ...moved, ...after]);
}

export function applyRouteAdjustments(
  points: RoutePoint[],
  adjustments: ConnectorRouteAdjustment[],
): RoutePoint[] {
  return adjustments.reduce(
    (current, adjustment) =>
      moveRouteSegment(current, adjustment.segment, adjustment.delta),
    points,
  );
}

function segmentIntersectsRect(
  a: RoutePoint,
  b: RoutePoint,
  rect: RouteRect,
): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return (
    maxX > rect.x &&
    minX < rect.x + rect.width &&
    maxY > rect.y &&
    minY < rect.y + rect.height
  );
}

function inflate(rect: RouteRect, margin: number): RouteRect {
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + margin * 2,
    height: rect.height + margin * 2,
  };
}

/**
 * The route must leave each handle stub going outward: the segment right
 * after a stub cannot turn back over it towards the widget.
 */
function stubsKeepDirection(points: RoutePoint[]): boolean {
  if (points.length < 4) {
    return true;
  }
  const last = points.length - 1;
  const outward = (
    handle: RoutePoint,
    stubEnd: RoutePoint,
    next: RoutePoint,
  ): boolean => {
    const dx = Math.sign(stubEnd.x - handle.x);
    const dy = Math.sign(stubEnd.y - handle.y);
    return (next.x - stubEnd.x) * dx + (next.y - stubEnd.y) * dy >= -EPSILON;
  };
  return (
    outward(points[0], points[1], points[2]) &&
    outward(points[last], points[last - 1], points[last - 2])
  );
}

/**
 * A route is valid when the stubs keep pointing outward and no segment
 * other than the two handle stubs runs through the source or target widget.
 */
export function isRouteClear(
  points: RoutePoint[],
  rects: RouteRect[],
  margin = ROUTE_WIDGET_MARGIN,
): boolean {
  if (!stubsKeepDirection(points)) {
    return false;
  }
  const inflated = rects.map((rect) => inflate(rect, margin));
  for (let index = 1; index <= points.length - 3; index += 1) {
    for (const rect of inflated) {
      if (segmentIntersectsRect(points[index], points[index + 1], rect)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Limits a drag so the route does not run through the source or target
 * widget. If the route already crossed them before the drag, it is left
 * free so the user can drag it out.
 */
export function clampSegmentDelta(
  points: RoutePoint[],
  segment: number,
  delta: number,
  rects: RouteRect[],
): number {
  if (!isRouteClear(points, rects)) {
    return delta;
  }
  if (isRouteClear(moveRouteSegment(points, segment, delta), rects)) {
    return delta;
  }
  let valid = 0;
  let invalid = delta;
  for (let step = 0; step < 18; step += 1) {
    const middle = (valid + invalid) / 2;
    if (isRouteClear(moveRouteSegment(points, segment, middle), rects)) {
      valid = middle;
    } else {
      invalid = middle;
    }
  }
  return Math.round(valid * 10) / 10 || 0;
}

export function resolveConnectorRoute(raw: unknown): ConnectorRoute | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (
    typeof record.signature !== "string" ||
    !Array.isArray(record.adjustments)
  ) {
    return null;
  }
  const adjustments = record.adjustments
    .filter(
      (item): item is ConnectorRouteAdjustment =>
        Boolean(item) &&
        typeof item === "object" &&
        Number.isInteger((item as ConnectorRouteAdjustment).segment) &&
        Number.isFinite((item as ConnectorRouteAdjustment).delta),
    )
    .slice(0, MAX_ADJUSTMENTS);
  if (adjustments.length === 0) {
    return null;
  }
  return { signature: record.signature, adjustments };
}

/**
 * Appends an adjustment made on the current route. Adjustments are replayed
 * in order, so each one refers to the segment indexes of the route as it was
 * when the user dragged it. Returns null when nothing is left to store.
 */
export function withRouteAdjustment(
  route: ConnectorRoute | null,
  signature: string,
  adjustment: ConnectorRouteAdjustment,
): ConnectorRoute | null {
  const base =
    route && route.signature === signature ? [...route.adjustments] : [];
  if (Math.abs(adjustment.delta) >= EPSILON) {
    base.push(adjustment);
  }
  return base.length > 0 ? { signature, adjustments: base } : null;
}

export interface ResolvedRoute {
  points: RoutePoint[];
  /** Points before the stored adjustments were applied. */
  defaultPoints: RoutePoint[];
  signature: string;
  /** Stored route that applies to the current shape, if any. */
  route: ConnectorRoute | null;
}

export function resolveRoutePoints(
  endpoints: RouteEndpoints,
  rawRoute: unknown,
): ResolvedRoute {
  const defaultPoints = getDefaultRoutePoints(endpoints);
  const signature = getRouteSignature(defaultPoints, endpoints);
  const stored = resolveConnectorRoute(rawRoute);
  const route = stored && stored.signature === signature ? stored : null;
  return {
    points: route
      ? applyRouteAdjustments(defaultPoints, route.adjustments)
      : defaultPoints,
    defaultPoints,
    signature,
    route,
  };
}

function distance(a: RoutePoint, b: RoutePoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** SVG path through the route points, with rounded corners. */
export function routePointsToPath(points: RoutePoint[], radius = 0): string {
  if (points.length === 0) {
    return "";
  }
  let path = `M${points[0].x} ${points[0].y}`;
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index];
    const next = points[index + 1];
    if (!next || radius <= 0 || collinear(points[index - 1], point, next)) {
      path += ` L${point.x} ${point.y}`;
      continue;
    }
    const previous = points[index - 1];
    const size = Math.min(
      distance(previous, point) / 2,
      distance(point, next) / 2,
      radius,
    );
    const inDx = Math.sign(point.x - previous.x);
    const inDy = Math.sign(point.y - previous.y);
    const outDx = Math.sign(next.x - point.x);
    const outDy = Math.sign(next.y - point.y);
    path += ` L${point.x - inDx * size} ${point.y - inDy * size}`;
    path += ` Q${point.x} ${point.y} ${point.x + outDx * size} ${point.y + outDy * size}`;
  }
  return path;
}
