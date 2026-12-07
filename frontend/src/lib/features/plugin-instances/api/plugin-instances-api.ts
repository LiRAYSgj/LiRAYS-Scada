import { apiFetch } from "$lib/core/http/api-fetch";
import type {
  PluginCollection,
  PluginInstance,
  PluginInstanceInput,
  PluginInstanceUpdate,
  VariableType,
} from "../types";

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  message?: string;
  field?: string;
}

/** A rejected request; `field` is the dotted path of the input at fault, such as `config.target.host`. */
export class PluginInstanceError extends Error {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "PluginInstanceError";
    this.field = field;
  }
}

async function request<T>(
  path: string,
  init?: RequestInit,
): Promise<T | undefined> {
  const response = await apiFetch(path, {
    credentials: "include",
    ...init,
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      ...(init?.headers ?? {}),
    },
  });
  let envelope: ApiEnvelope<T>;
  try {
    envelope = (await response.json()) as ApiEnvelope<T>;
  } catch {
    throw new Error(
      `Request failed: ${response.status} ${response.statusText}`,
    );
  }
  if (!response.ok || envelope.success === false) {
    throw new PluginInstanceError(
      envelope.message ||
        `Request failed: ${response.status} ${response.statusText}`,
      envelope.field,
    );
  }
  return envelope.data;
}

/** Fetches an API envelope and returns its `data`, throwing `PluginInstanceError` on rejection. */
export async function requestData<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const data = await request<T>(path, init);
  if (data === undefined) {
    throw new Error("Invalid server response");
  }
  return data;
}

export function listPluginCollections(): Promise<PluginCollection[]> {
  return requestData<PluginCollection[]>("/api/plugin-collections");
}

/** Sorted paths of the variables below `folder`, at any depth, optionally of some types only. */
export function listNamespaceVariables(
  folder: string,
  types: VariableType[] = [],
): Promise<string[]> {
  const query = new URLSearchParams({ under: folder });
  if (types.length > 0) {
    query.set("types", types.join(","));
  }
  return requestData<string[]>(`/api/namespace/variables?${query}`);
}

export function listPluginInstances(
  basePath: string,
): Promise<PluginInstance[]> {
  return requestData<PluginInstance[]>(basePath);
}

export function createPluginInstance(
  basePath: string,
  input: PluginInstanceInput,
): Promise<PluginInstance> {
  return requestData<PluginInstance>(basePath, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updatePluginInstance(
  basePath: string,
  id: string,
  update: PluginInstanceUpdate,
): Promise<PluginInstance> {
  return requestData<PluginInstance>(`${basePath}/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(update),
  });
}

export async function deletePluginInstance(
  basePath: string,
  id: string,
): Promise<void> {
  await request<unknown>(`${basePath}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
