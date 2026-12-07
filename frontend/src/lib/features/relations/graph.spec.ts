import { describe, expect, it } from "vitest";
import {
  actorFlows,
  buildFocus,
  buildModel as buildModelWith,
  buildOverview,
  folderOf,
  reach,
} from "./graph";
import type {
  AccessOf,
  Graph,
  InstanceKind,
  RelationInstance,
  RelationsSnapshot,
} from "./types";

const ACCESS: Record<string, Record<string, "read" | "write" | "readwrite">> = {
  gauge: { value: "read" },
  slider: { command: "readwrite" },
  dial: { value: "read", command: "write" },
};
const accessOf: AccessOf = (type, key) => ACCESS[type]?.[key] ?? null;
const buildModel = (snapshot: RelationsSnapshot, views = true) =>
  buildModelWith(snapshot, accessOf, { views });

function snapshot(
  paths: string[],
  instances: [InstanceKind, string, string[], string[]][],
): RelationsSnapshot {
  const index = (path: string) => paths.indexOf(path);
  const built: RelationInstance[] = instances.map(
    ([kind, name, inputs, outputs]) => ({
      id: name,
      kind,
      name,
      plugin_type: "test",
      status: { state: "running", last_error: null },
      inputs: inputs.map(index),
      outputs: outputs.map(index),
    }),
  );
  return {
    instances: built,
    views: [],
    variables: paths.map((path) => ({ path, data_type: "float" })),
  };
}

const edge = (graph: Graph, source: string, target: string) =>
  graph.edges.find((e) => e.source === source && e.target === target);

// sim writes /a/t1, /a/t2, /b/raw; avg reads /a/* and /hmi/sp, writes /calc/avg;
// udp reads /a/t1 and /calc/avg; /spare is unused.
const plant = snapshot(
  ["/a/t1", "/a/t2", "/b/raw", "/calc/avg", "/hmi/sp", "/spare"],
  [
    ["inbound", "sim", [], ["/a/t1", "/a/t2", "/b/raw"]],
    ["transform", "avg", ["/a/t1", "/a/t2", "/hmi/sp"], ["/calc/avg"]],
    ["outbound", "udp", ["/a/t1", "/calc/avg"], []],
  ],
);

describe("buildOverview", () => {
  const model = buildModel(plant);

  it("aggregates the variables each writer hands to each reader", () => {
    const graph = buildOverview(model, { showOrphans: true, groupDepth: 0 });
    expect(edge(graph, "a:0", "a:1")?.vars.sort()).toEqual([0, 1]);
    // /a/t1 is shared: it appears on both edges leaving the simulator.
    expect(edge(graph, "a:0", "a:2")?.vars).toEqual([0]);
    expect(edge(graph, "a:1", "a:2")?.vars).toEqual([3]);
    expect(edge(graph, "o:no_writer", "a:1")?.vars).toEqual([4]);
    expect(edge(graph, "a:0", "o:no_reader")?.vars).toEqual([2]);
    const unused = graph.nodes.find((n) => n.id === "o:unused");
    expect(unused?.vars).toEqual([5]);
    expect(unused?.layer).toBe("first");
    expect(graph.nodes.find((n) => n.id === "a:2")?.layer).toBe("last");
  });

  it("drops orphan groups and their edges when hidden", () => {
    const graph = buildOverview(model, { showOrphans: false, groupDepth: 0 });
    expect(graph.nodes.some((n) => n.id.startsWith("o:"))).toBe(false);
    expect(graph.edges).toHaveLength(3);
  });

  it("routes variables through namespace folders when grouped", () => {
    const graph = buildOverview(model, { showOrphans: true, groupDepth: 1 });
    const folder = graph.nodes.find((n) => n.id === "f:/a");
    expect(folder?.vars).toEqual([0, 1]);
    expect(folder?.subtitle).toBe("2 variables");
    expect(edge(graph, "a:0", "f:/a")?.vars).toEqual([0, 1]);
    expect(edge(graph, "f:/a", "a:1")?.vars).toEqual([0, 1]);
    expect(edge(graph, "f:/a", "a:2")?.vars).toEqual([0]);
    expect(edge(graph, "a:0", "a:1")).toBeUndefined();
    // A top-level variable belongs to the root folder.
    expect(graph.nodes.find((n) => n.id === "f:/")).toBeUndefined();
  });

  it("marks instances without connections", () => {
    const lonely = buildModel(snapshot(["/x"], [["outbound", "idle", [], []]]));
    const graph = buildOverview(lonely, { showOrphans: true, groupDepth: 0 });
    expect(graph.nodes.find((n) => n.id === "a:0")?.subtitle).toContain(
      "no connections",
    );
  });
});

describe("folderOf", () => {
  it("never returns the variable itself", () => {
    expect(folderOf("/plant/line1/motor/temp", 2)).toBe("/plant/line1");
    expect(folderOf("/plant/temp", 3)).toBe("/plant");
    expect(folderOf("/temp", 1)).toBe("/");
  });
});

describe("buildFocus", () => {
  it("expands a variable by hops across writers and readers", () => {
    const model = buildModel(plant);
    const one = buildFocus(model, { type: "variable", index: 3 }, 1);
    expect(one.nodes.map((n) => n.id).sort()).toEqual(["a:1", "a:2", "v:3"]);
    expect(one.nodes.find((n) => n.id === "v:3")?.focus).toBe(true);
    const two = buildFocus(model, { type: "variable", index: 3 }, 2);
    // Two hops upstream reach the transform's inputs, including the one nobody writes.
    expect(edge(two, "v:4", "a:1")?.vars).toEqual([4]);
    expect(two.nodes.some((n) => n.id === "v:0")).toBe(true);
    const three = buildFocus(model, { type: "variable", index: 3 }, 3);
    expect(edge(three, "o:no_writer", "v:4")?.vars).toEqual([4]);
    expect(edge(three, "a:0", "v:0")).toBeDefined();
  });

  it("caps variables per side and keeps the rest's connections in a +N node", () => {
    const temps = Array.from({ length: 9 }, (_, i) => `/line/m${i}/temp`);
    const model = buildModel(
      snapshot(temps.concat(["/line/m3/speed"]), [
        ["inbound", "sim", [], temps],
        ["transform", "calc", temps, ["/line/m3/speed"]],
        ["outbound", "panel", ["/line/m8/temp"], []],
      ]),
    );
    const graph = buildFocus(model, { type: "variable", index: 9 }, 3, 3);
    const shown = graph.nodes
      .filter((n) => n.kind === "variable")
      .map((n) => n.title);
    // Path similarity to the focused variable first, then the most connected, then by path.
    expect(shown).toEqual([
      "/line/m3/speed",
      "/line/m3/temp",
      "/line/m8/temp",
      "/line/m0/temp",
    ]);
    const more = graph.nodes.find((n) => n.id === "m:1:in");
    expect(more?.title).toBe("+6 more variables");
    expect(edge(graph, "m:1:in", "a:1")?.vars).toHaveLength(6);
    // The hidden inputs still lead back to their writer.
    expect(edge(graph, "a:0", "m:1:in")?.vars).toHaveLength(6);
    expect(edge(graph, "v:9", "o:no_reader")?.vars).toEqual([9]);
  });
});

describe("views", () => {
  // The Boiler view shows /a/t1 and /spare, sets /hmi/sp with a slider, and has a dial
  // that both shows /calc/avg and sets /b/raw, plus a widget no manifest declares.
  const withViews: RelationsSnapshot = {
    ...plant,
    views: [
      {
        id: "boiler",
        name: "Boiler",
        error: null,
        widgets: [
          {
            id: "g",
            widget_type: "gauge",
            label: "T1",
            bindings: { value: [0, 5] },
          },
          {
            id: "s",
            widget_type: "slider",
            label: "SP",
            bindings: { command: [4] },
          },
          {
            id: "d",
            widget_type: "dial",
            label: "Dial",
            bindings: { value: [3], command: [2] },
          },
          {
            id: "x",
            widget_type: "removed",
            label: "Old",
            bindings: { value: [1] },
          },
        ],
      },
    ],
  };

  it("splits each view into controls that write and displays that read", () => {
    const model = buildModel(withViews);
    const [controls, displays] = model.actors.slice(3);
    expect(controls).toMatchObject({
      kind: "control",
      name: "Boiler · controls",
      inputs: [],
      outputs: [2, 4],
    });
    expect(displays).toMatchObject({
      kind: "display",
      name: "Boiler · displays",
      inputs: [0, 1, 3, 5],
      outputs: [],
    });
    // The slider shows its setpoint too, but only as a writer.
    expect(model.readers[4].map((a) => model.actors[a].name)).toEqual(["avg"]);
    expect(model.unknownBindings).toBe(1);
    // Only a display shows /spare, and /b/raw is written twice but read by nobody known.
    expect(model.orphans).toEqual({
      no_writer: [5],
      no_reader: [2],
      unused: [],
    });
  });

  it("puts controls first and displays last in the overview", () => {
    const graph = buildOverview(buildModel(withViews), {
      showOrphans: true,
      groupDepth: 0,
    });
    expect(graph.nodes.find((n) => n.id === "a:3")).toMatchObject({
      layer: "first",
      subtitle: "2 widgets",
    });
    expect(graph.nodes.find((n) => n.id === "a:4")).toMatchObject({
      layer: "last",
      subtitle: "3 widgets",
    });
    expect(edge(graph, "a:3", "a:1")?.vars).toEqual([4]);
    expect(edge(graph, "a:1", "a:4")?.vars).toEqual([3]);
  });

  it("leaves views out of the lineage when hidden", () => {
    const model = buildModel(withViews, false);
    expect(model.actors).toHaveLength(3);
    expect(model.orphans).toEqual({
      no_writer: [4],
      no_reader: [2],
      unused: [5],
    });
  });
});

describe("reach and flows", () => {
  const model = buildModel(plant);

  it("highlights the whole chain but stops at orphan groups", () => {
    const graph = buildOverview(model, { showOrphans: true, groupDepth: 0 });
    const { nodes } = reach(graph, "a:2");
    expect([...nodes].sort()).toEqual(["a:0", "a:1", "a:2", "o:no_writer"]);
    expect(reach(graph, "o:no_writer").nodes.has("a:2")).toBe(true);
  });

  it("counts inputs per writer and outputs per reader", () => {
    expect(actorFlows(model, 1)).toEqual({
      receives: [
        ["a:0", 2],
        ["o:no_writer", 1],
      ],
      sends: [["a:2", 1]],
    });
  });
});
