import type { WidgetBindingAccess } from "$lib/features/graph/assets/types";
import type {
  PluginInstanceState,
  VariableType,
} from "$lib/features/plugin-instances/types";

/** Mirrors `RelationsSnapshot` from `src/http/resources/relations.rs`. */
export type InstanceKind = "inbound" | "transform" | "outbound";

export interface RelationInstance {
  id: string;
  kind: InstanceKind;
  name: string;
  plugin_type: string;
  status: { state: PluginInstanceState; last_error: string | null };
  /** Indices into `variables`. */
  inputs: number[];
  outputs: number[];
}

export interface RelationVariable {
  path: string;
  /** Missing for paths a configuration names before the variable exists. */
  data_type: VariableType | null;
}

export interface RelationWidget {
  /** Node id inside the view canvas. */
  id: string;
  widget_type: string;
  label: string;
  /** Indices into `variables`, by binding key. */
  bindings: Record<string, number[]>;
}

export interface RelationView {
  id: string;
  name: string;
  widgets: RelationWidget[];
  /** Why the saved canvas could not be read. */
  error: string | null;
}

export interface RelationsSnapshot {
  instances: RelationInstance[];
  views: RelationView[];
  variables: RelationVariable[];
}

/** Access of a widget binding from its manifest; `null` when the type or key is unknown. */
export type AccessOf = (
  widgetType: string,
  bindingKey: string,
) => WidgetBindingAccess | null;

/** One widget binding as a view node sees it. */
export interface WidgetUse {
  widget: RelationWidget;
  key: string;
  /** Unknown bindings count as reads. */
  known: boolean;
  vars: number[];
}

/**
 * A node that reads or writes variables: an integration, or the controls (writing
 * bindings) or displays (reading bindings) of one view.
 */
export type ActorKind = InstanceKind | "control" | "display";

export interface Actor {
  /** Stable across snapshots: the instance id, or the view id plus the kind. */
  key: string;
  kind: ActorKind;
  name: string;
  /** Sorted indices into the snapshot's variables. */
  inputs: number[];
  outputs: number[];
  /** Index into the snapshot's instances, for integrations. */
  instance?: number;
  /** Index into the snapshot's views, for view nodes. */
  view?: number;
  widgets?: WidgetUse[];
}

export type OrphanKind = "no_writer" | "no_reader" | "unused";

export type GraphNodeKind =
  | ActorKind
  | OrphanKind
  | "folder"
  | "variable"
  | "more";

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  title: string;
  subtitle: string;
  width: number;
  height: number;
  /** Index into the model's actors, for integration and view nodes. */
  actor?: number;
  /** Index into the snapshot's variables, for variable nodes. */
  variable?: number;
  /** Variables a folder, orphan or "+N more" node stands for. */
  vars?: number[];
  /** ELK layer constraint. */
  layer?: "first" | "last";
  focus?: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  /** Variables carried from `source` to `target`. */
  vars: number[];
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type FocusTarget =
  | { type: "actor"; index: number }
  | { type: "variable"; index: number };

export interface Point {
  x: number;
  y: number;
}

/** A graph with ELK positions; edges carry their routed SVG path. */
export interface PositionedGraph {
  nodes: (GraphNode & Point)[];
  edges: (GraphEdge & { path: string })[];
  width: number;
  height: number;
}

export type Selection =
  | { type: "node"; id: string }
  | { type: "edge"; id: string };
