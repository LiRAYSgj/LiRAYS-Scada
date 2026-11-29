import { describe, expect, it } from "vitest";
import type { Node } from "@xyflow/svelte";
import {
  canvasContentFingerprint,
  deserializeCanvasState,
  serializeCanvasState,
} from "./types";

describe("views/types metadata persistence", () => {
  it("strips min/max from bound tags and sourceNode on serialize", () => {
    const nodes: Node[] = [
      {
        id: "n1",
        type: "plantAsset",
        position: { x: 0, y: 0 },
        data: {
          assetKind: "tank",
          title: "Tank 1",
          bindings: {
            level: [
              {
                id: "Area.Line.Level",
                name: "Level",
                path: "/Area/Line/Level",
                kind: "tag",
                min: 10,
                max: 90,
              },
            ],
          },
          sourceNode: {
            id: "Area.Line.Level",
            name: "Level",
            path: "/Area/Line/Level",
            kind: "tag",
            min: 10,
            max: 90,
          },
        },
      },
    ];

    const json = serializeCanvasState(nodes, [], { x: 0, y: 0, zoom: 1 });
    const parsed = JSON.parse(json) as { nodes: Node[] };
    const data = parsed.nodes[0].data as Record<string, unknown>;
    const boundTag = (
      (data.bindings as Record<string, unknown>).level as Array<
        Record<string, unknown>
      >
    )[0];
    const sourceNode = data.sourceNode as Record<string, unknown>;

    expect(boundTag.min).toBeUndefined();
    expect(boundTag.max).toBeUndefined();
    expect(sourceNode.min).toBeUndefined();
    expect(sourceNode.max).toBeUndefined();
  });

  it("strips runtime live values from plant assets on serialize", () => {
    const nodes: Node[] = [
      {
        id: "n1",
        type: "plantAsset",
        position: { x: 0, y: 0 },
        data: {
          assetKind: "light",
          title: "Light 1",
          liveValue: true,
          liveValues: {
            state: true,
          },
        },
      },
    ];

    const json = serializeCanvasState(nodes, [], { x: 0, y: 0, zoom: 1 });
    const parsed = JSON.parse(json) as { nodes: Node[] };
    const data = parsed.nodes[0].data as Record<string, unknown>;

    expect(data.liveValue).toBeUndefined();
    expect(data.liveValues).toBeUndefined();
  });

  it("strips runtime live values from legacy canvas json on deserialize", () => {
    const parsed = deserializeCanvasState(
      JSON.stringify({
        version: 1,
        nodes: [
          {
            id: "n1",
            type: "plantAsset",
            position: { x: 0, y: 0 },
            data: {
              assetKind: "light",
              title: "Light 1",
              liveValue: 1,
              liveValues: { state: 1 },
            },
          },
        ],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      }),
    );
    const data = parsed.nodes[0].data as Record<string, unknown>;

    expect(data.liveValue).toBeUndefined();
    expect(data.liveValues).toBeUndefined();
  });
});

describe("canvasContentFingerprint", () => {
  const base = (): Node[] => [
    {
      id: "n1",
      type: "plantAsset",
      position: { x: 10, y: 20 },
      width: 120,
      height: 100,
      data: {
        assetKind: "alarm",
        title: "Level",
        bindings: { value: [{ id: "a.level", name: "level", path: "/a/level", kind: "tag", min: 0, max: 100 }] },
        sourceNode: { id: "a.level", name: "level", path: "/a/level", kind: "tag" },
        widgetConfig: { thresholds: { levels: [] } },
      },
    },
  ];

  it("ignores selection, live values, runtime flags and refreshed tag metadata", () => {
    const changed = base();
    changed[0].selected = true;
    changed[0].measured = { width: 120, height: 100 };
    const data = changed[0].data as Record<string, unknown>;
    data.liveValue = 42;
    data.liveValues = { value: 42 };
    data.interactionMode = "runtime";
    data.onWriteValue = () => undefined;
    data.bindings = { value: [{ id: "a.level", name: "level", path: "/a/level", kind: "tag", unit: "%" }] };
    expect(canvasContentFingerprint(changed, [])).toBe(canvasContentFingerprint(base(), []));
  });

  it("changes when a widget moves, is relabeled or configured, or an edge is added", () => {
    const original = canvasContentFingerprint(base(), []);
    const moved = base();
    moved[0].position = { x: 50, y: 20 };
    expect(canvasContentFingerprint(moved, [])).not.toBe(original);
    const relabeled = base();
    (relabeled[0].data as Record<string, unknown>).title = "Tank level";
    expect(canvasContentFingerprint(relabeled, [])).not.toBe(original);
    const configured = base();
    (configured[0].data as Record<string, unknown>).widgetConfig = { thresholds: { levels: [{ value: 10 }] } };
    expect(canvasContentFingerprint(configured, [])).not.toBe(original);
    expect(
      canvasContentFingerprint(base(), [{ id: "e1", source: "n1", target: "n2" }]),
    ).not.toBe(original);
  });

  it("does not depend on key order", () => {
    const reordered = base().map((node) => ({ data: node.data, position: node.position, id: node.id, type: node.type, height: node.height, width: node.width }));
    expect(canvasContentFingerprint(reordered as Node[], [])).toBe(canvasContentFingerprint(base(), []));
  });
});
