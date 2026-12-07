import ELK, { type ElkNode } from "elkjs/lib/elk-api.js";
import elkWorkerUrl from "elkjs/lib/elk-worker.min.js?url";
import type { Graph, Point, PositionedGraph } from "./types";

const LAYOUT_OPTIONS: Record<string, string> = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.edgeRouting": "ORTHOGONAL",
  "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
  "elk.layered.crossingMinimization.greedySwitch.type": "TWO_SIDED",
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
  "elk.layered.cycleBreaking.strategy": "GREEDY",
  "elk.layered.thoroughness": "40",
  "elk.layered.spacing.nodeNodeBetweenLayers": "264",
  "elk.spacing.nodeNode": "84",
  "elk.spacing.edgeEdge": "22",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "22",
  "elk.layered.spacing.edgeNodeBetweenLayers": "41",
  "elk.separateConnectedComponents": "false",
};

const CORNER_RADIUS = 10;

/** An orthogonal polyline as an SVG path whose corners are rounded by up to `radius`. */
export function roundedPath(points: Point[], radius = CORNER_RADIUS): string {
  if (points.length === 0) return "";
  let path = `M${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const before = Math.hypot(b.x - a.x, b.y - a.y);
    const after = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(radius, before / 2, after / 2);
    if (r <= 0) {
      path += ` L${b.x},${b.y}`;
      continue;
    }
    const start = {
      x: b.x + ((a.x - b.x) * r) / before,
      y: b.y + ((a.y - b.y) * r) / before,
    };
    const end = {
      x: b.x + ((c.x - b.x) * r) / after,
      y: b.y + ((c.y - b.y) * r) / after,
    };
    path += ` L${start.x},${start.y} Q${b.x},${b.y} ${end.x},${end.y}`;
  }
  const last = points[points.length - 1];
  return points.length > 1 ? `${path} L${last.x},${last.y}` : path;
}

/**
 * Runs ELK in a dedicated web worker, so large graphs never block the page.
 * Create one per mounted section and `dispose` it when the section closes.
 */
export class RelationsLayout {
  private elk = new ELK({ workerUrl: elkWorkerUrl });

  async layout(graph: Graph): Promise<PositionedGraph> {
    const result: ElkNode = await this.elk.layout({
      id: "root",
      layoutOptions: LAYOUT_OPTIONS,
      children: graph.nodes.map((node) => ({
        id: node.id,
        width: node.width,
        height: node.height,
        layoutOptions: node.layer
          ? {
              "elk.layered.layering.layerConstraint":
                node.layer === "first" ? "FIRST" : "LAST",
            }
          : undefined,
      })),
      edges: graph.edges.map((edge) => ({
        id: edge.id,
        sources: [edge.source],
        targets: [edge.target],
      })),
    });
    const positions = new Map(
      (result.children ?? []).map((child) => [child.id, child]),
    );
    const routes = new Map((result.edges ?? []).map((edge) => [edge.id, edge]));
    const nodes = graph.nodes.map((node) => {
      const placed = positions.get(node.id);
      return { ...node, x: placed?.x ?? 0, y: placed?.y ?? 0 };
    });
    const edges = graph.edges.map((edge) => {
      const section = routes.get(edge.id)?.sections?.[0];
      const points = section
        ? [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]
        : [];
      return { ...edge, path: roundedPath(points) };
    });
    return {
      nodes,
      edges,
      width: result.width ?? 0,
      height: result.height ?? 0,
    };
  }

  dispose(): void {
    this.elk.terminateWorker();
  }
}
