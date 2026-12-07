import type {
  AccessOf,
  Actor,
  ActorKind,
  FocusTarget,
  Graph,
  GraphEdge,
  GraphNode,
  GraphNodeKind,
  OrphanKind,
  RelationsSnapshot,
  WidgetUse,
} from "./types";

/** Most variables drawn on each side of an integration in the focus view. */
export const FOCUS_CAP = 6;

export const ORPHAN_LABELS: Record<
  OrphanKind,
  { title: string; hint: string }
> = {
  no_writer: {
    title: "No known writer",
    hint: "SDK clients or scripts may write it",
  },
  no_reader: {
    title: "No known reader",
    hint: "SDK clients or scripts may read it",
  },
  unused: { title: "Not referenced", hint: "no integration or view uses it" },
};

export const KIND_LABELS: Record<GraphNodeKind, string> = {
  inbound: "Inbound",
  transform: "Transform",
  outbound: "Outbound",
  control: "View controls",
  display: "View displays",
  no_writer: "Orphans",
  no_reader: "Orphans",
  unused: "Orphans",
  folder: "Folder",
  variable: "Variable",
  more: "Grouped variables",
};

export const KIND_COLORS: Record<GraphNodeKind, string> = {
  inbound: "var(--relations-inbound)",
  transform: "var(--relations-transform)",
  outbound: "var(--relations-outbound)",
  control: "var(--relations-control)",
  display: "var(--relations-display)",
  no_writer: "var(--relations-no-writer)",
  no_reader: "var(--relations-no-reader)",
  unused: "var(--relations-unused)",
  folder: "var(--muted-foreground)",
  variable: "var(--muted-foreground)",
  more: "var(--muted-foreground)",
};

/** Kinds drawn in the first and last layers, as sources and sinks. */
const FIRST_KINDS = new Set<GraphNodeKind>(["inbound", "control"]);
const LAST_KINDS = new Set<GraphNodeKind>(["outbound", "display"]);

const SIZE = {
  actor: { width: 240, height: 54 },
  folder: { width: 210, height: 46 },
  variable: { width: 290, height: 40 },
  more: { width: 230, height: 46 },
};

export const formatCount = (count: number): string =>
  count.toLocaleString("en");

export const plural = (count: number, word: string): string =>
  `${formatCount(count)} ${word}${count === 1 ? "" : "s"}`;

export const actorNodeId = (index: number): string => `a:${index}`;
export const variableNodeId = (index: number): string => `v:${index}`;
export const orphanNodeId = (kind: OrphanKind): string => `o:${kind}`;

export interface ModelOptions {
  /** Include the controls and displays of views. */
  views: boolean;
}

/** The snapshot as actors, plus per variable the actors writing and reading it. */
export interface RelationsModel {
  snapshot: RelationsSnapshot;
  actors: Actor[];
  writers: number[][];
  readers: number[][];
  orphans: Record<OrphanKind, number[]>;
  /** Widget bindings whose type or key no registered widget manifest declares. */
  unknownBindings: number;
}

const sortedUnion = (lists: number[][]): number[] =>
  [...new Set(lists.flat())].sort((a, b) => a - b);

/**
 * Turns each view into up to two actors: its controls write the variables of writing
 * bindings (`write` and `readwrite`), and its displays read those of `read` bindings. A
 * control showing the value it sets is a writer only, otherwise every controlled variable
 * would have a known reader. Bindings the manifests do not declare count as reads.
 */
export function buildModel(
  snapshot: RelationsSnapshot,
  accessOf: AccessOf,
  options: ModelOptions = { views: true },
): RelationsModel {
  const actors: Actor[] = snapshot.instances.map((instance, index) => ({
    key: instance.id,
    kind: instance.kind,
    name: instance.name,
    inputs: instance.inputs,
    outputs: instance.outputs,
    instance: index,
  }));
  let unknownBindings = 0;
  snapshot.views.forEach((view, index) => {
    const controls: WidgetUse[] = [];
    const displays: WidgetUse[] = [];
    for (const widget of view.widgets) {
      for (const [key, vars] of Object.entries(widget.bindings)) {
        const access = accessOf(widget.widget_type, key);
        if (access === null) unknownBindings += 1;
        const use = { widget, key, known: access !== null, vars };
        (access === "write" || access === "readwrite"
          ? controls
          : displays
        ).push(use);
      }
    }
    if (!options.views) return;
    const add = (kind: ActorKind, uses: WidgetUse[], label: string) => {
      if (uses.length === 0) return;
      const vars = sortedUnion(uses.map((use) => use.vars));
      actors.push({
        key: `${view.id}:${kind}`,
        kind,
        name: `${view.name} · ${label}`,
        inputs: kind === "display" ? vars : [],
        outputs: kind === "control" ? vars : [],
        view: index,
        widgets: uses,
      });
    };
    add("control", controls, "controls");
    add("display", displays, "displays");
  });

  const writers: number[][] = snapshot.variables.map(() => []);
  const readers: number[][] = snapshot.variables.map(() => []);
  actors.forEach((actor, index) => {
    for (const variable of actor.outputs) writers[variable]?.push(index);
    for (const variable of actor.inputs) readers[variable]?.push(index);
  });
  const orphans: Record<OrphanKind, number[]> = {
    no_writer: [],
    no_reader: [],
    unused: [],
  };
  snapshot.variables.forEach((_, index) => {
    const written = writers[index].length > 0;
    const read = readers[index].length > 0;
    if (!written && !read) orphans.unused.push(index);
    else if (!written) orphans.no_writer.push(index);
    else if (!read) orphans.no_reader.push(index);
  });
  return { snapshot, actors, writers, readers, orphans, unknownBindings };
}

/** Distinct widgets behind a view actor. */
export const widgetCount = (actor: Actor): number =>
  new Set(actor.widgets?.map((use) => use.widget)).size;

function actorNode(model: RelationsModel, index: number): GraphNode {
  const actor = model.actors[index];
  const instance =
    actor.instance === undefined
      ? undefined
      : model.snapshot.instances[actor.instance];
  return {
    id: actorNodeId(index),
    kind: actor.kind,
    title: actor.name,
    subtitle: instance
      ? `${instance.plugin_type} · ${instance.status.state}`
      : plural(widgetCount(actor), "widget"),
    actor: index,
    ...SIZE.actor,
  };
}

function orphanNode(
  kind: OrphanKind,
  vars: number[],
  subtitle?: string,
): GraphNode {
  return {
    id: orphanNodeId(kind),
    kind,
    title: ORPHAN_LABELS[kind].title,
    subtitle: subtitle ?? plural(vars.length, "variable"),
    vars,
    ...SIZE.actor,
  };
}

class GraphBuilder {
  nodes = new Map<string, GraphNode>();
  private edges = new Map<
    string,
    { source: string; target: string; vars: Set<number> }
  >();

  node(node: GraphNode): string {
    if (!this.nodes.has(node.id)) this.nodes.set(node.id, node);
    return node.id;
  }

  edge(source: string, target: string, vars: Iterable<number>): void {
    const id = `${source}>${target}`;
    let edge = this.edges.get(id);
    if (!edge) {
      edge = { source, target, vars: new Set() };
      this.edges.set(id, edge);
    }
    for (const variable of vars) edge.vars.add(variable);
  }

  build(): Graph {
    const edges: GraphEdge[] = [...this.edges].map(([id, edge]) => ({
      id,
      source: edge.source,
      target: edge.target,
      vars: [...edge.vars],
    }));
    return { nodes: [...this.nodes.values()], edges };
  }
}

/** Folder of `path` at most `depth` segments deep, never the variable itself. */
export function folderOf(path: string, depth: number): string {
  const segments = path.split("/").filter(Boolean);
  return `/${segments.slice(0, Math.min(depth, segments.length - 1)).join("/")}`;
}

export interface OverviewOptions {
  showOrphans: boolean;
  /** 0 draws writer→reader edges; 1–3 route them through namespace folders of that depth. */
  groupDepth: number;
}

/**
 * Actors (and orphan groups) as nodes; an edge A→B aggregates the variables A writes and B
 * reads. Variables without a known writer or reader flow from or into their orphan group.
 */
export function buildOverview(
  model: RelationsModel,
  options: OverviewOptions,
): Graph {
  const { snapshot, writers, readers } = model;
  const graph = new GraphBuilder();
  const noWriter: number[] = [];
  const noReader: number[] = [];
  model.actors.forEach((_, index) => graph.node(actorNode(model, index)));
  const noWriterId = orphanNodeId("no_writer");
  const noReaderId = orphanNodeId("no_reader");

  snapshot.variables.forEach((variable, index) => {
    const ws = writers[index].map(actorNodeId);
    const rs = readers[index].map(actorNodeId);
    if (ws.length === 0 && rs.length === 0) return;
    if (ws.length === 0 || rs.length === 0) {
      if (!options.showOrphans) return;
      if (ws.length === 0) {
        ws.push(noWriterId);
        noWriter.push(index);
      } else {
        rs.push(noReaderId);
        noReader.push(index);
      }
    }
    if (options.groupDepth > 0) {
      const path = folderOf(variable.path, options.groupDepth);
      const id = `f:${path}`;
      const folder = graph.nodes.get(id) ?? {
        id,
        kind: "folder" as const,
        title: path,
        subtitle: "",
        vars: [],
        ...SIZE.folder,
      };
      graph.node(folder);
      folder.vars?.push(index);
      for (const writer of ws) graph.edge(writer, id, [index]);
      for (const reader of rs) graph.edge(id, reader, [index]);
    } else {
      for (const writer of ws)
        for (const reader of rs) graph.edge(writer, reader, [index]);
    }
  });

  if (noWriter.length > 0)
    graph.node({ ...orphanNode("no_writer", noWriter), layer: "first" });
  if (noReader.length > 0)
    graph.node({ ...orphanNode("no_reader", noReader), layer: "last" });
  const unused = model.orphans.unused;
  if (options.showOrphans && unused.length > 0) {
    graph.node({ ...orphanNode("unused", unused), layer: "first" });
  }

  const result = graph.build();
  const connected = new Set(
    result.edges.flatMap((edge) => [edge.source, edge.target]),
  );
  for (const node of result.nodes) {
    if (node.kind === "folder")
      node.subtitle = plural(node.vars?.length ?? 0, "variable");
    if (FIRST_KINDS.has(node.kind)) node.layer = "first";
    if (LAST_KINDS.has(node.kind)) node.layer = "last";
    if (node.actor !== undefined && !connected.has(node.id))
      node.subtitle += " · no connections";
  }
  return result;
}

type Frontier =
  | { type: "variable"; index: number; key: string }
  | { type: "actor"; index: number; key: string }
  | { type: "more"; vars: number[]; key: string };

/**
 * Neighborhood of `focus` up to `hops` steps upstream and downstream, with real variables
 * as nodes. Each actor shows at most `cap` variables per side, preferring those that
 * share path segments with a focused variable, then the most connected; the rest collapse
 * into a "+N more" node that keeps their connections.
 */
export function buildFocus(
  model: RelationsModel,
  focus: FocusTarget,
  hops: number,
  cap = FOCUS_CAP,
): Graph {
  const { snapshot, writers, readers } = model;
  const graph = new GraphBuilder();
  const variableNode = (index: number): string => {
    const variable = snapshot.variables[index];
    return graph.node({
      id: variableNodeId(index),
      kind: "variable",
      title: variable.path,
      subtitle: `${variable.data_type ?? "not created yet"} · ${plural(writers[index].length, "writer")} · ${plural(readers[index].length, "reader")}`,
      variable: index,
      ...SIZE.variable,
    });
  };
  const focusSegments = new Set(
    focus.type === "variable"
      ? snapshot.variables[focus.index].path.split("/").filter(Boolean)
      : [],
  );
  const similarity = (index: number): number =>
    snapshot.variables[index].path
      .split("/")
      .filter((s) => s && focusSegments.has(s)).length;
  const connections = (index: number): number =>
    writers[index].length + readers[index].length;
  const pick = (ids: number[]): [number[], number[]] => {
    const sorted = [...ids].sort(
      (a, b) =>
        Number(focus.type === "variable" && b === focus.index) -
          Number(focus.type === "variable" && a === focus.index) ||
        similarity(b) - similarity(a) ||
        connections(b) - connections(a) ||
        snapshot.variables[a].path.localeCompare(snapshot.variables[b].path),
    );
    return [sorted.slice(0, cap), sorted.slice(cap)];
  };

  const focusKey =
    focus.type === "variable"
      ? variableNode(focus.index)
      : graph.node(actorNode(model, focus.index));
  const focused = graph.nodes.get(focusKey);
  if (focused) focused.focus = true;

  for (const upstream of [true, false]) {
    const link = (from: string, to: string, vars: number[]) =>
      upstream ? graph.edge(to, from, vars) : graph.edge(from, to, vars);
    const seen = new Set([focusKey]);
    let frontier: Frontier[] = [
      focus.type === "variable"
        ? { type: "variable", index: focus.index, key: focusKey }
        : { type: "actor", index: focus.index, key: focusKey },
    ];
    for (let hop = 0; hop < hops && frontier.length > 0; hop++) {
      const next: Frontier[] = [];
      for (const item of frontier) {
        if (item.type === "actor") {
          const actor = model.actors[item.index];
          const [shown, hidden] = pick(upstream ? actor.inputs : actor.outputs);
          for (const index of shown) {
            const key = variableNode(index);
            link(item.key, key, [index]);
            if (!seen.has(key)) {
              seen.add(key);
              next.push({ type: "variable", index, key });
            }
          }
          if (hidden.length > 0) {
            const key = graph.node({
              id: `m:${item.index}:${upstream ? "in" : "out"}`,
              kind: "more",
              title: `+${plural(hidden.length, "more variable")}`,
              subtitle: `${upstream ? "inputs of" : "outputs of"} ${actor.name}`,
              vars: hidden,
              ...SIZE.more,
            });
            link(item.key, key, hidden);
            if (!seen.has(key)) {
              seen.add(key);
              next.push({ type: "more", vars: hidden, key });
            }
          }
          continue;
        }
        const vars = item.type === "variable" ? [item.index] : item.vars;
        const groups = new Map<string, number[]>();
        for (const variable of vars) {
          const linked = (upstream ? writers : readers)[variable].map(
            actorNodeId,
          );
          for (const key of linked.length > 0
            ? linked
            : [orphanNodeId(upstream ? "no_writer" : "no_reader")]) {
            groups.set(key, [...(groups.get(key) ?? []), variable]);
          }
        }
        for (const [key, groupVars] of groups) {
          if (key.startsWith("o:")) {
            const kind = upstream ? "no_writer" : "no_reader";
            graph.node(orphanNode(kind, [], ORPHAN_LABELS[kind].hint));
          } else {
            graph.node(actorNode(model, Number(key.slice(2))));
          }
          link(item.key, key, groupVars);
          if (!seen.has(key) && key.startsWith("a:")) {
            seen.add(key);
            next.push({ type: "actor", index: Number(key.slice(2)), key });
          }
        }
      }
      frontier = next;
    }
  }

  const result = graph.build();
  for (const node of result.nodes) {
    if (node.kind === "no_writer" || node.kind === "no_reader") {
      node.vars = [
        ...new Set(
          result.edges
            .filter((e) => e.source === node.id || e.target === node.id)
            .flatMap((e) => e.vars),
        ),
      ];
    }
  }
  return result;
}

/** Nodes and edges upstream and downstream of `nodeId`, not continuing through orphan groups. */
export function reach(
  graph: Graph,
  nodeId: string,
): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set([nodeId]);
  const edges = new Set<string>();
  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge]);
  }
  for (const downstream of [true, false]) {
    const stack = [nodeId];
    const seen = new Set([nodeId]);
    while (stack.length > 0) {
      const current = stack.pop() as string;
      for (const edge of (downstream ? outgoing : incoming).get(current) ??
        []) {
        const other = downstream ? edge.target : edge.source;
        edges.add(edge.id);
        nodes.add(other);
        if (!seen.has(other)) {
          seen.add(other);
          if (!other.startsWith("o:")) stack.push(other);
        }
      }
    }
  }
  return { nodes, edges };
}

/** For an actor: counts of its inputs per writer and of its outputs per reader (orphans included). */
export function actorFlows(
  model: RelationsModel,
  index: number,
): { receives: [string, number][]; sends: [string, number][] } {
  const actor = model.actors[index];
  const tally = (vars: number[], linked: number[][], orphan: OrphanKind) => {
    const counts = new Map<string, number>();
    for (const variable of vars) {
      const keys =
        linked[variable].length > 0
          ? linked[variable].map(actorNodeId)
          : [orphanNodeId(orphan)];
      for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]);
  };
  return {
    receives: tally(actor.inputs, model.writers, "no_writer"),
    sends: tally(actor.outputs, model.readers, "no_reader"),
  };
}
