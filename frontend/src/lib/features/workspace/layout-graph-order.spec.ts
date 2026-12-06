import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/svelte";
import {
  applyNodeOrderByIds,
  applyStackOrder,
  getNextNodeZIndex,
  getNextStackZIndex,
  getOrderedStackKeys,
  normalizeStackZIndexes,
  reorderStackKeys,
  stackOnTop,
  type StackKey,
  getNodeZIndex,
  getOrderedNodeIdsByZ,
  normalizeNodeZIndexes,
} from "./layout-graph-order";

function makeNode(id: string, zIndex?: number): Node {
  return {
    id,
    type: "plantAsset",
    position: { x: 0, y: 0 },
    data: {},
    zIndex,
  } as Node;
}

describe("layout-graph-order", () => {
  it("uses explicit zIndex when finite and falls back to index otherwise", () => {
    expect(getNodeZIndex(makeNode("a", 5), 0)).toBe(5);
    expect(getNodeZIndex(makeNode("a"), 2)).toBe(3);
    expect(getNodeZIndex(makeNode("a", Number.NaN), 2)).toBe(3);
  });

  it("orders ids by zIndex and original index as tie-breaker", () => {
    const nodes = [makeNode("a", 2), makeNode("b", 1), makeNode("c", 2)];
    expect(getOrderedNodeIdsByZ(nodes)).toEqual(["b", "a", "c"]);
  });

  it("normalizes zIndex values to a contiguous ordering", () => {
    const nodes = [makeNode("a", 9), makeNode("b", 3), makeNode("c", 3)];
    const result = normalizeNodeZIndexes(nodes);
    expect(result.changed).toBe(true);
    expect(result.nodes.map((node) => node.zIndex)).toEqual([3, 1, 2]);
  });

  it("returns unchanged when nodes are already normalized", () => {
    const nodes = [makeNode("a", 1), makeNode("b", 2), makeNode("c", 3)];
    const result = normalizeNodeZIndexes(nodes);
    expect(result.changed).toBe(false);
    expect(result.nodes).toBe(nodes);
  });

  it("applies explicit order ids to node zIndex values", () => {
    const nodes = [makeNode("a", 1), makeNode("b", 2), makeNode("c", 3)];
    const result = applyNodeOrderByIds(nodes, ["c", "a", "b"]);
    expect(result.changed).toBe(true);
    expect(result.nodes.map((node) => [node.id, node.zIndex])).toEqual([
      ["a", 2],
      ["b", 3],
      ["c", 1],
    ]);
  });

  it("respects empty order list and leaves nodes unchanged", () => {
    const nodes = [makeNode("a", 1)];
    const result = applyNodeOrderByIds(nodes, []);
    expect(result.changed).toBe(false);
    expect(result.nodes).toBe(nodes);
  });

  it("computes the next zIndex from the current max", () => {
    expect(getNextNodeZIndex([])).toBe(1);
    expect(getNextNodeZIndex([makeNode("a", 7), makeNode("b", 3)])).toBe(8);
  });
});

describe("combined node/edge stacking", () => {
  const edge = (id: string, zIndex?: number): Edge => ({
    id,
    source: "a",
    target: "b",
    zIndex,
  });

  it("keeps legacy edges without zIndex behind every node", () => {
    const keys = getOrderedStackKeys(
      [makeNode("a", 1), makeNode("b", 2)],
      [edge("e1")],
    );
    expect(keys).toEqual(["edge:e1", "node:a", "node:b"]);
  });

  it("brings a selected edge in front of a node and back again", () => {
    const nodes = [makeNode("rect", 1), makeNode("motor", 2)];
    const edges = [edge("e1", 0)];
    const ordered = getOrderedStackKeys(nodes, edges);
    const front = reorderStackKeys(ordered, new Set(["edge:e1"]), "front");
    const applied = applyStackOrder(nodes, edges, front);
    expect(applied.changed).toBe(true);
    expect(applied.edges[0].zIndex).toBe(3);
    expect(applied.nodes.map((node) => node.zIndex)).toEqual([1, 2]);

    const back = reorderStackKeys(
      getOrderedStackKeys(applied.nodes, applied.edges),
      new Set(["edge:e1"]),
      "back",
    );
    const restored = applyStackOrder(applied.nodes, applied.edges, back);
    expect(restored.edges[0].zIndex).toBe(1);
    expect(restored.nodes.map((node) => node.zIndex)).toEqual([2, 3]);
  });

  it("moves one step forward and backward", () => {
    const keys: StackKey[] = ["node:a", "edge:e", "node:b"];
    expect(reorderStackKeys(keys, new Set(["node:a"]), "forward")).toEqual([
      "edge:e",
      "node:a",
      "node:b",
    ]);
    expect(reorderStackKeys(keys, new Set(["node:b"]), "backward")).toEqual([
      "node:a",
      "node:b",
      "edge:e",
    ]);
  });

  it("normalizes nodes and edges into one contiguous order", () => {
    const result = normalizeStackZIndexes(
      [makeNode("a", 5), makeNode("b", 9)],
      [edge("e", 7)],
    );
    expect(result.nodes.map((node) => node.zIndex)).toEqual([1, 3]);
    expect(result.edges[0].zIndex).toBe(2);
  });

  it("stacks pasted items on top preserving their relative order", () => {
    const stacked = stackOnTop(
      [makeNode("a", 1)],
      [edge("e0", 2)],
      [makeNode("p1", 4), makeNode("p2", 1)],
      [edge("pe", 2)],
    );
    expect(stacked.nodes.map((node) => node.zIndex)).toEqual([5, 3]);
    expect(stacked.edges[0].zIndex).toBe(4);
    expect(getNextStackZIndex(stacked.nodes, stacked.edges)).toBe(6);
  });
});
