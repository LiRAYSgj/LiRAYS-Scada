<script lang="ts">
  import type { Snippet } from "svelte";
  import { Maximize, Minus, Plus } from "lucide-svelte";
  import type { PluginInstanceState } from "$lib/features/plugin-instances/types";
  import { formatCount, KIND_COLORS, reach } from "../graph";
  import type { GraphNode, GraphNodeKind, PositionedGraph, Selection } from "../types";

  interface Props {
    graph: PositionedGraph | null;
    /** Instance states by node id, for the status dots. */
    states: Map<string, PluginInstanceState>;
    selection: Selection | null;
    /** Overview edges always scale with their count; focus edges only when they carry several. */
    scaleSingleEdges: boolean;
    busy: boolean;
    onSelect: (selection: Selection | null) => void;
    onOpen: (node: GraphNode) => void;
    /** Controls floating over the top-left corner. */
    overlay?: Snippet;
  }

  let { graph, states, selection, scaleSingleEdges, busy, onSelect, onOpen, overlay }: Props = $props();

  const STRIPE = 28;
  const MIN_ZOOM = 0.15;
  const MAX_ZOOM = 3;

  /** 16×16 stroke icons drawn in white on the node stripe. */
  const ICONS: Partial<Record<GraphNodeKind, string>> = {
    inbound: "M9 3h4v10H9 M2 8h8 M7 5l3 3-3 3",
    transform: "M2 5h3.5l5 6H14 M2 11h3.5l5-6H14 M12 3l2 2-2 2 M12 9l2 2-2 2",
    outbound: "M7 3H3v10h4 M6 8h8 M11 5l3 3-3 3",
    control:
      "M2 4.5h12 M2 11.5h12 M7.3 4.5a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z M12.3 11.5a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z",
    display: "M2.5 11.5a5.5 5.5 0 0 1 11 0 M8 11.5l2.6-3.6 M2 13.5h12",
    no_writer: "M10.5 2.5l3 3L6 13H3v-3z M2 2l12 12",
    no_reader:
      "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z M10 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M2 2l12 12",
    unused: "M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0z M3.8 3.8l8.4 8.4",
  };


  const STATE_FILL: Record<PluginInstanceState, string> = {
    running: "fill-emerald-500",
    error: "fill-destructive",
    stopped: "fill-amber-500",
    disabled: "fill-muted-foreground/40",
  };

  let width = $state(0);
  let height = $state(0);
  let svg = $state<SVGSVGElement | null>(null);
  let view = $state({ x: 0, y: 0, k: 1 });
  let drag: { x: number; y: number; viewX: number; viewY: number } | null = null;
  let dragged = false;
  let dragging = $state(false);
  let hoveredNode = $state<string | null>(null);
  let hoveredEdge = $state<{ id: string; x: number; y: number } | null>(null);

  const byId = $derived(new Map(graph?.nodes.map((node) => [node.id, node]) ?? []));
  const maxCount = $derived(Math.max(1, ...(graph?.edges.map((edge) => edge.vars.length) ?? [])));
  const highlight = $derived(graph && hoveredNode ? reach(graph, hoveredNode) : null);
  const tooltip = $derived.by(() => {
    const edge = hoveredEdge && graph?.edges.find((e) => e.id === hoveredEdge?.id);
    if (!edge || !hoveredEdge) return null;
    const count = edge.vars.length;
    return {
      x: hoveredEdge.x,
      y: hoveredEdge.y,
      text: `${byId.get(edge.source)?.title} → ${byId.get(edge.target)?.title}: ${formatCount(count)} variable${count === 1 ? "" : "s"}`,
    };
  });

  function strokeWidth(count: number): number {
    if (!scaleSingleEdges && count <= 1) return 1.2;
    return 1.2 + (3.2 * Math.log10(1 + count)) / Math.log10(1 + maxCount);
  }

  function clipStart(text: string, max: number): string {
    return text.length > max ? `…${text.slice(text.length - max + 1)}` : text;
  }

  function clipEnd(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }

  function fit(): void {
    if (!graph || graph.nodes.length === 0 || width === 0 || height === 0) return;
    const margin = 40;
    const x0 = Math.min(...graph.nodes.map((n) => n.x)) - margin;
    const y0 = Math.min(...graph.nodes.map((n) => n.y)) - margin;
    const x1 = Math.max(...graph.nodes.map((n) => n.x + n.width)) + margin;
    const y1 = Math.max(...graph.nodes.map((n) => n.y + n.height)) + margin;
    const k = Math.max(MIN_ZOOM, Math.min(1.2, width / (x1 - x0), height / (y1 - y0)));
    view = { k, x: (width - (x1 - x0) * k) / 2 - x0 * k, y: (height - (y1 - y0) * k) / 2 - y0 * k };
    fitted = true;
  }

  function zoomAt(factor: number, cx: number, cy: number): void {
    const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.k * factor));
    view = { k, x: cx - ((cx - view.x) * k) / view.k, y: cy - ((cy - view.y) * k) / view.k };
    fitted = false;
  }

  // Fit each new layout, and again on resize (such as hiding the inspector) unless the
  // user has panned or zoomed since.
  let fittedGraph: PositionedGraph | null = null;
  let fitted = false;
  $effect(() => {
    if (width > 0 && height > 0 && (graph !== fittedGraph || fitted)) {
      fittedGraph = graph;
      fit();
    }
  });

  $effect(() => {
    const element = svg;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  });

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    drag = { x: event.clientX, y: event.clientY, viewX: view.x, viewY: view.y };
    dragged = false;
  }

  function onPointerMove(event: PointerEvent): void {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!dragged && Math.abs(dx) + Math.abs(dy) > 3) {
      dragged = true;
      dragging = true;
      svg?.setPointerCapture(event.pointerId);
    }
    if (dragged) {
      view = { ...view, x: drag.viewX + dx, y: drag.viewY + dy };
      fitted = false;
    }
  }

  function onPointerUp(): void {
    drag = null;
    dragging = false;
  }

  function targetOf(event: Event): { node?: string; edge?: string } {
    const element = (event.target as Element | null)?.closest("[data-node],[data-edge]");
    return {
      node: element?.getAttribute("data-node") ?? undefined,
      edge: element?.getAttribute("data-edge") ?? undefined,
    };
  }

  function onClick(event: MouseEvent): void {
    if (dragged) return;
    const { node, edge } = targetOf(event);
    onSelect(node ? { type: "node", id: node } : edge ? { type: "edge", id: edge } : null);
  }

  function onDoubleClick(event: MouseEvent): void {
    const { node } = targetOf(event);
    const target = node ? byId.get(node) : undefined;
    if (target) onOpen(target);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape") onSelect(null);
  }

  function onEdgeMove(event: MouseEvent, id: string): void {
    const rect = svg?.getBoundingClientRect();
    if (rect) hoveredEdge = { id, x: event.clientX - rect.left + 12, y: event.clientY - rect.top + 12 };
  }

  const isSelected = (type: "node" | "edge", id: string) =>
    selection?.type === type && selection.id === id;
</script>

<div
  class="relations-canvas relative min-h-0 min-w-0 flex-1 overflow-hidden"
  class:cursor-grabbing={dragging}
  class:cursor-grab={!dragging}
  bind:clientWidth={width}
  bind:clientHeight={height}
>
  <!-- Pointer pan/zoom surface; nodes and edges are also reachable from search and the side panel. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <svg
    bind:this={svg}
    class="block h-full w-full select-none"
    class:opacity-40={busy}
    class:dim={highlight !== null}
    role="application"
    aria-label="Relations graph"
    tabindex="-1"
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    onclick={onClick}
    ondblclick={onDoubleClick}
    onkeydown={onKeyDown}
  >
    <defs>
      <marker
        id="relations-arrow"
        viewBox="0 0 10 10"
        refX="9"
        refY="5"
        markerWidth="6"
        markerHeight="6"
        orient="auto-start-reverse"
      >
        <path d="M0 1L9 5L0 9z" fill="var(--relations-edge)" />
      </marker>
    </defs>
    {#if graph}
      <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
        {#each graph.edges as edge (edge.id)}
          {@const orphan = edge.source.startsWith("o:") || edge.target.startsWith("o:")}
          <g
            class="edge"
            class:selected={isSelected("edge", edge.id)}
            class:hi={highlight?.edges.has(edge.id)}
            data-edge={edge.id}
            role="presentation"
            onmousemove={(event) => onEdgeMove(event, edge.id)}
            onmouseleave={() => (hoveredEdge = null)}
          >
            <path
              class="visible-path"
              d={edge.path}
              stroke-width={strokeWidth(edge.vars.length).toFixed(2)}
              stroke-dasharray={orphan ? "5 4" : undefined}
              marker-end="url(#relations-arrow)"
            />
            <path class="hit-path" d={edge.path} />
          </g>
        {/each}
        {#each graph.nodes as node (node.id)}
          {@const color = KIND_COLORS[node.kind]}
          {@const icon = ICONS[node.kind]}
          {@const state = states.get(node.id)}
          {@const dashed =
            node.kind === "no_writer" || node.kind === "no_reader" || node.kind === "unused" || node.kind === "more"}
          <g
            class="node"
            class:selected={isSelected("node", node.id)}
            class:focus={node.focus}
            class:hi={highlight?.nodes.has(node.id)}
            data-node={node.id}
            transform={`translate(${node.x},${node.y})`}
            role="presentation"
            onmouseenter={() => (hoveredNode = node.id)}
            onmouseleave={() => (hoveredNode = null)}
          >
            <title>{node.title}</title>
            <rect
              class="box"
              width={node.width}
              height={node.height}
              rx="8"
              stroke-dasharray={dashed ? "4 3" : undefined}
              style={dashed && node.kind !== "more" ? `stroke:${color}` : undefined}
            />
            {#if node.kind === "variable"}
              <circle cx="14" cy={node.height / 2} r="4" fill={color} />
              <text class="mono title" x="26" y={node.height / 2 - 2}>{clipStart(node.title, 37)}</text>
              <text class="subtitle" x="26" y={node.height / 2 + 12}>{node.subtitle}</text>
            {:else if node.kind === "folder"}
              <path
                transform={`translate(12,${node.height / 2 - 7})`}
                d="M1 3h5l2 2h7v8H1z"
                fill="none"
                stroke={color}
                stroke-width="1.4"
              />
              <text class="mono title" x="34" y={node.height / 2 + 4}>{clipStart(node.title, 24)}</text>
            {:else}
              {@const textX = icon ? STRIPE + 10 : 16}
              {#if icon}
                <path
                  d={`M8 0H${STRIPE}V${node.height}H8A8 8 0 0 1 0 ${node.height - 8}V8A8 8 0 0 1 8 0Z`}
                  fill={color}
                />
                <path class="icon" transform={`translate(6,${node.height / 2 - 8})`} d={icon} />
              {:else}
                <rect width="4" height={node.height} rx="2" fill={color} />
              {/if}
              {#if state}
                <circle class={STATE_FILL[state]} cx={node.width - 14} cy="15" r="4" />
              {/if}
              <text
                class="title strong"
                class:muted={state === "stopped" || state === "disabled"}
                x={textX}
                y={node.subtitle ? node.height / 2 - 3 : node.height / 2 + 4}>{clipEnd(node.title, 26)}</text
              >
              {#if node.subtitle}
                <text class="subtitle" x={textX} y={node.height / 2 + 13}>{clipEnd(node.subtitle, 34)}</text>
              {/if}
            {/if}
          </g>
        {/each}
      </g>
    {/if}
  </svg>

  {#if tooltip}
    <div
      class="pointer-events-none absolute z-20 rounded-md bg-foreground px-2 py-1 text-xs whitespace-nowrap text-background"
      style={`left:${tooltip.x}px;top:${tooltip.y}px`}
    >
      {tooltip.text}
    </div>
  {/if}

  {#if overlay}
    <div class="absolute top-3 right-3 left-3 z-10">
      {@render overlay()}
    </div>
  {/if}

  <div
    class="absolute bottom-3 left-3 flex flex-col overflow-hidden rounded-md border border-border bg-card text-foreground shadow-sm"
  >
    {#each [{ icon: Plus, label: "Zoom in", run: () => zoomAt(1.25, width / 2, height / 2) }, { icon: Minus, label: "Zoom out", run: () => zoomAt(0.8, width / 2, height / 2) }, { icon: Maximize, label: "Fit to view", run: fit }] as control, index (control.label)}
      <button
        type="button"
        class="flex size-8 items-center justify-center hover:bg-muted"
        class:border-t={index > 0}
        class:border-border={index > 0}
        title={control.label}
        aria-label={control.label}
        onclick={control.run}
      >
        <control.icon class="size-4" />
      </button>
    {/each}
  </div>
</div>

<style>
  .relations-canvas {
    background-image: radial-gradient(var(--border) 1px, transparent 1px);
    background-size: 18px 18px;
  }
  svg {
    outline: none;
    transition: opacity 0.2s;
  }
  .edge .visible-path {
    fill: none;
    stroke: var(--relations-edge);
  }
  .edge .hit-path {
    fill: none;
    stroke: transparent;
    stroke-width: 14;
    cursor: pointer;
  }
  .edge:hover .visible-path,
  .edge.selected .visible-path,
  svg.dim .edge.hi .visible-path {
    stroke: var(--primary);
  }
  .node {
    cursor: pointer;
  }
  .node .box {
    fill: var(--card);
    stroke: var(--border);
    stroke-width: 1;
  }
  .node:hover .box {
    stroke: var(--muted-foreground);
  }
  .node.selected .box {
    stroke: var(--primary);
    stroke-width: 2;
  }
  .node.focus .box {
    stroke: var(--primary);
    stroke-width: 2.5;
    fill: var(--bg-selected);
  }
  .node .icon {
    fill: none;
    stroke: #fff;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .title {
    font-size: 12px;
    fill: var(--foreground);
  }
  .title.strong {
    font-size: 13px;
    font-weight: 600;
  }
  .title.muted {
    fill: var(--muted-foreground);
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
  }
  .subtitle {
    font-size: 11px;
    fill: var(--muted-foreground);
  }
  svg.dim .node:not(.hi) {
    opacity: 0.25;
  }
  svg.dim .edge:not(.hi) {
    opacity: 0.12;
  }
</style>
