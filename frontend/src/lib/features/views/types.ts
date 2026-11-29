import type { Edge, Node, Viewport } from "@xyflow/svelte";

export interface ScadaView {
  id: string;
  name: string;
  description: string;
  is_entry_point: boolean;
  canvas_json: string;
  created_at: number;
  updated_at: number;
}

export interface ViewInputPayload {
  name: string;
  description: string;
  is_entry_point?: boolean;
  canvas_json: string;
}

export interface ViewsPage {
  items: ScadaView[];
  total: number;
  page: number;
  page_size: number;
  sort_by: "name" | "updated_at" | "is_entry_point";
  sort_direction: "asc" | "desc";
}

export type RightPaneMode = "views-list" | "view-editor";
export type CanvasMode = "edit" | "play";

interface SerializedCanvasState {
  version: number;
  nodes: Node[];
  edges: Edge[];
  viewport: Viewport;
}

function stripFunctions(_key: string, value: unknown): unknown {
  if (typeof value === "function") {
    return undefined;
  }
  return value;
}

type NodeRecord = Record<string, unknown>;

function stripBoundTagRuntimeMeta(tag: unknown): unknown {
  if (!tag || typeof tag !== "object") {
    return tag;
  }
  const record = tag as NodeRecord;
  const { min: _min, max: _max, ...rest } = record;
  return rest;
}

function sanitizePlantAssetNode(node: Node): Node {
  if (node.type !== "plantAsset") {
    return node;
  }

  const data = (node.data ?? {}) as NodeRecord;
  const rawBindings = data.bindings;
  const rawSourceNode = data.sourceNode;

  const sanitizedBindings =
    rawBindings && typeof rawBindings === "object"
      ? Object.fromEntries(
          Object.entries(rawBindings as Record<string, unknown>).map(
            ([bindingKey, tags]) => [
              bindingKey,
              Array.isArray(tags)
                ? tags.map((tag) => stripBoundTagRuntimeMeta(tag))
                : tags,
            ],
          ),
        )
      : rawBindings;

  const nextData: NodeRecord = {
    ...data,
    bindings: sanitizedBindings,
    sourceNode: stripBoundTagRuntimeMeta(rawSourceNode),
  };
  delete nextData.liveValue;
  delete nextData.liveValues;
  delete nextData.onWriteValue;
  delete nextData.onWriteBindingValue;
  delete nextData.onWidgetEvent;
  delete nextData.onOpenBindingConfig;

  return {
    ...node,
    data: nextData,
  };
}

export function serializeCanvasState(
  nodes: Node[],
  edges: Edge[],
  viewport: Viewport,
): string {
  const payload: SerializedCanvasState = {
    version: 1,
    nodes: nodes.map((node) => sanitizePlantAssetNode(node)),
    edges,
    viewport,
  };
  return JSON.stringify(payload, stripFunctions);
}

export function deserializeCanvasState(canvasJson: string): {
  nodes: Node[];
  edges: Edge[];
  viewport: Viewport;
} {
  if (!canvasJson || !canvasJson.trim()) {
    return { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  }

  try {
    const raw = JSON.parse(canvasJson) as Partial<SerializedCanvasState>;
    const nodes = Array.isArray(raw.nodes)
      ? (raw.nodes as Node[]).map((node) => sanitizePlantAssetNode(node))
      : [];
    const edges = Array.isArray(raw.edges) ? (raw.edges as Edge[]) : [];
    const viewport =
      raw.viewport &&
      typeof raw.viewport === "object" &&
      typeof raw.viewport.x === "number" &&
      typeof raw.viewport.y === "number" &&
      typeof raw.viewport.zoom === "number"
        ? raw.viewport
        : { x: 0, y: 0, zoom: 1 };

    return { nodes, edges, viewport };
  } catch {
    return { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  }
}

const VOLATILE_NODE_KEYS = new Set([
  "selected",
  "dragging",
  "resizing",
  "measured",
  "internals",
  "positionAbsolute",
]);
const VOLATILE_NODE_DATA_KEYS = new Set([
  "liveValue",
  "liveValues",
  "onWriteValue",
  "onWriteBindingValue",
  "onWidgetEvent",
  "onOpenBindingConfig",
  "interactionMode",
  "graphReadOnly",
  "connectDraftActive",
]);
const VOLATILE_EDGE_KEYS = new Set(["selected"]);

function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortedJson(item));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as NodeRecord)
        .sort()
        .filter((key) => typeof (value as NodeRecord)[key] !== "function")
        .map((key) => [key, sortedJson((value as NodeRecord)[key])]),
    );
  }
  if (typeof value === "number") {
    return Math.round(value * 100) / 100;
  }
  return value;
}

/** Bound tags only matter by id: their metadata is refreshed from the server. */
function tagIdOnly(tag: unknown): unknown {
  if (tag && typeof tag === "object" && "id" in (tag as NodeRecord)) {
    return (tag as NodeRecord).id;
  }
  return tag;
}

/**
 * A comparable fingerprint of what Save persists for a view canvas: widgets
 * (position, size, label, bindings, configuration, events) and connectors.
 * It leaves out the viewport (pan and zoom), selection, live values and other
 * runtime-only state, so it only changes when there is something worth saving.
 */
export function canvasContentFingerprint(nodes: Node[], edges: Edge[]): string {
  const normalizedNodes = nodes.map((node) => {
    const record: NodeRecord = {};
    for (const [key, value] of Object.entries(node)) {
      if (!VOLATILE_NODE_KEYS.has(key)) record[key] = value;
    }
    const data: NodeRecord = {};
    for (const [key, value] of Object.entries((node.data ?? {}) as NodeRecord)) {
      if (VOLATILE_NODE_DATA_KEYS.has(key)) continue;
      if (key === "sourceNode") {
        data[key] = tagIdOnly(value);
      } else if (key === "bindings" && value && typeof value === "object") {
        data[key] = Object.fromEntries(
          Object.entries(value as Record<string, unknown>).map(([bindingKey, tags]) => [
            bindingKey,
            Array.isArray(tags) ? tags.map((tag) => tagIdOnly(tag)) : tags,
          ]),
        );
      } else {
        data[key] = value;
      }
    }
    record.data = data;
    return record;
  });
  const normalizedEdges = edges.map((edge) => {
    const record: NodeRecord = {};
    for (const [key, value] of Object.entries(edge)) {
      if (!VOLATILE_EDGE_KEYS.has(key)) record[key] = value;
    }
    return record;
  });
  return JSON.stringify(sortedJson({ nodes: normalizedNodes, edges: normalizedEdges }));
}
