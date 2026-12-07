import { requestData } from "$lib/features/plugin-instances/api/plugin-instances-api";
import type { RelationsSnapshot } from "../types";

/** Static lineage snapshot: instance bindings, status and namespace metadata, never values. */
export function fetchRelations(): Promise<RelationsSnapshot> {
  return requestData<RelationsSnapshot>("/api/relations");
}
