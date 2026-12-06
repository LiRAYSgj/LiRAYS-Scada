import type { Edge, Node } from "@xyflow/svelte";

export function getNodeZIndex(node: Node, fallbackIndex: number): number {
  if (typeof node.zIndex === "number" && Number.isFinite(node.zIndex)) {
    return node.zIndex;
  }
  return fallbackIndex + 1;
}

export function getOrderedNodeIdsByZ(nodes: Node[]): string[] {
  return nodes
    .map((node, index) => ({
      id: node.id,
      zIndex: getNodeZIndex(node, index),
      index,
    }))
    .sort((a, b) => a.zIndex - b.zIndex || a.index - b.index)
    .map((entry) => entry.id);
}

export function normalizeNodeZIndexes(nodes: Node[]): {
  nodes: Node[];
  changed: boolean;
} {
  const orderedIds = getOrderedNodeIdsByZ(nodes);
  const zIndexById = new Map<string, number>();
  orderedIds.forEach((id, index) => {
    zIndexById.set(id, index + 1);
  });

  let changed = false;
  const normalized = nodes.map((node, index) => {
    const nextZIndex = zIndexById.get(node.id) ?? index + 1;
    const currentZIndex = getNodeZIndex(node, index);
    if (currentZIndex === nextZIndex) {
      return node;
    }
    changed = true;
    return {
      ...node,
      zIndex: nextZIndex,
    };
  });
  return { nodes: changed ? normalized : nodes, changed };
}

export function applyNodeOrderByIds(
  nodes: Node[],
  orderedIds: string[],
): { nodes: Node[]; changed: boolean } {
  if (orderedIds.length === 0) {
    return { nodes, changed: false };
  }
  const zIndexById = new Map<string, number>();
  orderedIds.forEach((id, index) => {
    zIndexById.set(id, index + 1);
  });

  let changed = false;
  const nextNodes = nodes.map((node, index) => {
    const nextZIndex = zIndexById.get(node.id);
    if (nextZIndex === undefined) {
      return node;
    }
    const currentZIndex = getNodeZIndex(node, index);
    if (currentZIndex === nextZIndex) {
      return node;
    }
    changed = true;
    return {
      ...node,
      zIndex: nextZIndex,
    };
  });

  return { nodes: nextNodes, changed };
}

export function getNextNodeZIndex(nodes: Node[]): number {
  if (nodes.length === 0) {
    return 1;
  }
  const max = nodes.reduce(
    (acc, node, index) => Math.max(acc, getNodeZIndex(node, index)),
    0,
  );
  return max + 1;
}

/*
 * Combined stacking order for nodes and edges.
 *
 * Nodes and edges share one z-index space so a connector can be placed in
 * front of a widget (e.g. an arrow over a background rectangle). Inside the
 * SvelteFlow viewport both layers end up in the same stacking context, so the
 * z-index values are directly comparable. On ties the node wins, because the
 * nodes layer comes after the edges layer in the DOM.
 *
 * Legacy edges without a zIndex keep their old look: they sort behind every
 * widget.
 */

export type StackKey = `node:${string}` | `edge:${string}`;

export function nodeStackKey(id: string): StackKey {
  return `node:${id}`;
}

export function edgeStackKey(id: string): StackKey {
  return `edge:${id}`;
}

function getEdgeZIndex(edge: Edge): number {
  if (typeof edge.zIndex === "number" && Number.isFinite(edge.zIndex)) {
    return edge.zIndex;
  }
  return 0;
}

export function getOrderedStackKeys(nodes: Node[], edges: Edge[]): StackKey[] {
  const entries = [
    ...edges.map((edge, index) => ({
      key: edgeStackKey(edge.id),
      zIndex: getEdgeZIndex(edge),
      layer: 0,
      index,
    })),
    ...nodes.map((node, index) => ({
      key: nodeStackKey(node.id),
      zIndex: getNodeZIndex(node, index),
      layer: 1,
      index,
    })),
  ];
  return entries
    .sort(
      (a, b) => a.zIndex - b.zIndex || a.layer - b.layer || a.index - b.index,
    )
    .map((entry) => entry.key);
}

export function applyStackOrder(
  nodes: Node[],
  edges: Edge[],
  orderedKeys: StackKey[],
): { nodes: Node[]; edges: Edge[]; changed: boolean } {
  const zByKey = new Map<StackKey, number>();
  orderedKeys.forEach((key, index) => {
    zByKey.set(key, index + 1);
  });

  let changed = false;
  const nextNodes = nodes.map((node) => {
    const nextZIndex = zByKey.get(nodeStackKey(node.id));
    if (nextZIndex === undefined || node.zIndex === nextZIndex) {
      return node;
    }
    changed = true;
    return { ...node, zIndex: nextZIndex };
  });
  const nextEdges = edges.map((edge) => {
    const nextZIndex = zByKey.get(edgeStackKey(edge.id));
    if (nextZIndex === undefined || edge.zIndex === nextZIndex) {
      return edge;
    }
    changed = true;
    return { ...edge, zIndex: nextZIndex };
  });

  return {
    nodes: changed ? nextNodes : nodes,
    edges: changed ? nextEdges : edges,
    changed,
  };
}

export function normalizeStackZIndexes(
  nodes: Node[],
  edges: Edge[],
): { nodes: Node[]; edges: Edge[]; changed: boolean } {
  return applyStackOrder(nodes, edges, getOrderedStackKeys(nodes, edges));
}

export function getNextStackZIndex(nodes: Node[], edges: Edge[]): number {
  const maxNode = nodes.reduce(
    (acc, node, index) => Math.max(acc, getNodeZIndex(node, index)),
    0,
  );
  const maxEdge = edges.reduce(
    (acc, edge) => Math.max(acc, getEdgeZIndex(edge)),
    0,
  );
  return Math.max(maxNode, maxEdge) + 1;
}

export type StackDirection = "back" | "backward" | "forward" | "front";

/** Moves the selected keys in the stack, keeping their relative order. */
export function reorderStackKeys(
  orderedKeys: StackKey[],
  selected: ReadonlySet<StackKey>,
  direction: StackDirection,
): StackKey[] {
  if (direction === "front") {
    return [
      ...orderedKeys.filter((key) => !selected.has(key)),
      ...orderedKeys.filter((key) => selected.has(key)),
    ];
  }
  if (direction === "back") {
    return [
      ...orderedKeys.filter((key) => selected.has(key)),
      ...orderedKeys.filter((key) => !selected.has(key)),
    ];
  }

  const shifted = [...orderedKeys];
  if (direction === "forward") {
    for (let index = shifted.length - 2; index >= 0; index -= 1) {
      const current = shifted[index];
      const next = shifted[index + 1];
      if (selected.has(current) && !selected.has(next)) {
        shifted[index] = next;
        shifted[index + 1] = current;
      }
    }
    return shifted;
  }

  for (let index = 1; index < shifted.length; index += 1) {
    const previous = shifted[index - 1];
    const current = shifted[index];
    if (selected.has(current) && !selected.has(previous)) {
      shifted[index - 1] = current;
      shifted[index] = previous;
    }
  }
  return shifted;
}

/**
 * Gives newly added nodes/edges z-indexes above everything that already
 * exists, keeping the relative order they had among themselves.
 */
export function stackOnTop(
  existingNodes: Node[],
  existingEdges: Edge[],
  newNodes: Node[],
  newEdges: Edge[],
): { nodes: Node[]; edges: Edge[] } {
  const base = getNextStackZIndex(existingNodes, existingEdges);
  const order = getOrderedStackKeys(newNodes, newEdges);
  const zByKey = new Map<StackKey, number>();
  order.forEach((key, index) => zByKey.set(key, base + index));
  return {
    nodes: newNodes.map((node) => ({
      ...node,
      zIndex: zByKey.get(nodeStackKey(node.id)) ?? base,
    })),
    edges: newEdges.map((edge) => ({
      ...edge,
      zIndex: zByKey.get(edgeStackKey(edge.id)) ?? base,
    })),
  };
}
