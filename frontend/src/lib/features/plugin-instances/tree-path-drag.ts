import type { VariableType } from "./types";

/** Drag payload carrying a namespace path from the variable tree into form fields. */
export const TREE_PATH_DRAG_MIME = "application/x-lirays-path";
/** Companion payload: `"folder"` when the dragged tree node is a folder. */
export const TREE_PATH_KIND_DRAG_MIME = "application/x-lirays-path-kind";
/** Companion payload: the variable's `VarDataType` name, such as `VAR_DATA_TYPE_FLOAT`. */
export const TREE_PATH_TYPE_DRAG_MIME = "application/x-lirays-path-type";

export interface TreePathDrop {
  path: string;
  isFolder: boolean;
  /** `null` for folders and when the tree has not loaded the type. */
  variableType: VariableType | null;
}

const VARIABLE_TYPES: Record<string, VariableType> = {
  VAR_DATA_TYPE_FLOAT: "float",
  VAR_DATA_TYPE_INTEGER: "integer",
  VAR_DATA_TYPE_BOOLEAN: "boolean",
  VAR_DATA_TYPE_TEXT: "text",
};

export function variableTypeOf(
  dataType: string | undefined,
): VariableType | null {
  return (dataType && VARIABLE_TYPES[dataType]) || null;
}

export function hasTreePath(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes(TREE_PATH_DRAG_MIME) ?? false;
}

export function readTreePath(event: DragEvent): TreePathDrop | null {
  const path = event.dataTransfer?.getData(TREE_PATH_DRAG_MIME)?.trim();
  if (!path) {
    return null;
  }
  return {
    path,
    isFolder:
      event.dataTransfer?.getData(TREE_PATH_KIND_DRAG_MIME) === "folder",
    variableType: variableTypeOf(
      event.dataTransfer?.getData(TREE_PATH_TYPE_DRAG_MIME),
    ),
  };
}

/** Pattern matching every variable below `folder` at any depth, including future ones. */
export function folderPattern(folder: string): string {
  const trimmed = folder.replace(/\/+$/, "");
  return `${trimmed}/**`;
}

/** Whether a variable of `type` may be dropped on a field accepting `accepts`; unknown types pass. */
export function acceptsVariable(
  accepts: VariableType[] | undefined,
  type: VariableType | null,
): boolean {
  return !accepts?.length || type === null || accepts.includes(type);
}

/** `current` followed by the entries of `added` it does not contain yet, in order. */
export function appendUniquePaths(
  current: string[],
  added: string[],
): string[] {
  const seen = new Set(current);
  const result = [...current];
  for (const path of added) {
    if (!seen.has(path)) {
      seen.add(path);
      result.push(path);
    }
  }
  return result;
}
