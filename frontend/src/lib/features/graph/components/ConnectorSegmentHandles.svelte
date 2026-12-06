<script lang="ts">
  import { onDestroy } from "svelte";
  import { EdgeLabel, useInternalNode, useSvelteFlow } from "@xyflow/svelte";
  import {
    clampSegmentDelta,
    getDraggableSegments,
    isHorizontalSegment,
    withRouteAdjustment,
    type ConnectorRoute,
    type RoutePoint,
    type RouteRect,
  } from "$lib/features/graph/connector-route";

  interface Props {
    edgeId: string;
    source: string;
    target: string;
    points: RoutePoint[];
    signature: string;
    route: ConnectorRoute | null;
  }

  let { edgeId, source, target, points, signature, route }: Props = $props();

  const MIN_SEGMENT_LENGTH = 18;

  const flow = useSvelteFlow();
  // svelte-ignore state_referenced_locally
  const sourceNode = useInternalNode(source);
  // svelte-ignore state_referenced_locally
  const targetNode = useInternalNode(target);

  interface DragState {
    segment: number;
    horizontal: boolean;
    start: number;
    basePoints: RoutePoint[];
    baseRoute: ConnectorRoute | null;
    signature: string;
  }

  let drag: DragState | null = null;

  let handles = $derived(
    getDraggableSegments(points)
      .map((segment) => {
        const a = points[segment];
        const b = points[segment + 1];
        return {
          segment,
          horizontal: isHorizontalSegment(a, b),
          length: Math.hypot(b.x - a.x, b.y - a.y),
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
        };
      })
      .filter((handle) => handle.length >= MIN_SEGMENT_LENGTH),
  );

  function nodeRect(
    node: ReturnType<typeof useInternalNode>["current"],
  ): RouteRect | null {
    if (!node) {
      return null;
    }
    const width = node.measured?.width ?? node.width ?? 0;
    const height = node.measured?.height ?? node.height ?? 0;
    if (!width || !height) {
      return null;
    }
    return {
      x: node.internals.positionAbsolute.x,
      y: node.internals.positionAbsolute.y,
      width,
      height,
    };
  }

  function widgetRects(): RouteRect[] {
    return [nodeRect(sourceNode.current), nodeRect(targetNode.current)].filter(
      (rect): rect is RouteRect => rect !== null,
    );
  }

  function writeRoute(next: ConnectorRoute | null): void {
    flow.updateEdge(edgeId, (edge) => {
      const data = { ...(edge.data ?? {}) } as Record<string, unknown>;
      if (next) {
        data.route = next;
      } else {
        delete data.route;
      }
      return { data };
    });
  }

  function pointerCoordinate(event: PointerEvent, horizontal: boolean): number {
    const position = flow.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    return horizontal ? position.y : position.x;
  }

  function handlePointerMove(event: PointerEvent): void {
    if (!drag) {
      return;
    }
    event.preventDefault();
    const rawDelta = pointerCoordinate(event, drag.horizontal) - drag.start;
    const delta = clampSegmentDelta(
      drag.basePoints,
      drag.segment,
      Math.round(rawDelta),
      widgetRects(),
    );
    writeRoute(
      withRouteAdjustment(drag.baseRoute, drag.signature, {
        segment: drag.segment,
        delta,
      }),
    );
  }

  function stopDrag(): void {
    drag = null;
    window.removeEventListener("pointermove", handlePointerMove);
    window.removeEventListener("pointerup", stopDrag);
    window.removeEventListener("pointercancel", stopDrag);
  }

  function startDrag(
    event: PointerEvent,
    handle: { segment: number; horizontal: boolean },
  ): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    drag = {
      segment: handle.segment,
      horizontal: handle.horizontal,
      start: pointerCoordinate(event, handle.horizontal),
      basePoints: points,
      baseRoute: route,
      signature,
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopDrag);
    window.addEventListener("pointercancel", stopDrag);
  }

  onDestroy(stopDrag);
</script>

{#each handles as handle (`${handle.segment}-${handle.horizontal}`)}
  <EdgeLabel x={handle.x} y={handle.y} transparent>
    <button
      type="button"
      class="connector-segment-handle nodrag nopan"
      class:horizontal={handle.horizontal}
      title="Drag to move this segment · double-click to reset the route"
      aria-label="Move connector segment"
      onpointerdown={(event) => startDrag(event, handle)}
      ondblclick={(event) => {
        event.stopPropagation();
        writeRoute(null);
      }}
    ></button>
  </EdgeLabel>
{/each}

<style>
  .connector-segment-handle {
    display: block;
    width: 8px;
    height: 18px;
    padding: 0;
    border: 1.5px solid #3b82f6;
    border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.25);
    cursor: ew-resize;
    touch-action: none;
  }

  .connector-segment-handle.horizontal {
    width: 18px;
    height: 8px;
    cursor: ns-resize;
  }

  .connector-segment-handle:hover {
    background: #3b82f6;
  }
</style>
