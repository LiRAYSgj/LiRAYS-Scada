/** Renders a plugin's `summary` template (see `PluginDescriptor::with_summary` in the backend). */

const PLACEHOLDER = /\{([^{}]+)\}/g;

/** Every value at `path`, crossing arrays (lists and tag lists) on the way. */
function valuesAtPath(value: unknown, keys: string[]): unknown[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => valuesAtPath(item, keys));
  }
  if (keys.length === 0) {
    return value === undefined || value === null || value === "" ? [] : [value];
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  const [key, ...rest] = keys;
  return valuesAtPath((value as Record<string, unknown>)[key], rest);
}

/**
 * The text that tells an instance apart from others of its collection, or `null`
 * when there is no template or none of its values is set. A placeholder with
 * several values shows the first one and how many more there are.
 */
export function renderSummary(
  template: string | undefined,
  config: Record<string, unknown>,
): string | null {
  if (!template) {
    return null;
  }
  let filled = false;
  const text = template.replace(PLACEHOLDER, (_, path: string) => {
    const values = valuesAtPath(config, path.split("."));
    if (values.length === 0) {
      return "";
    }
    filled = true;
    const first = String(values[0]);
    return values.length > 1 ? `${first} +${values.length - 1}` : first;
  });
  return filled ? text.trim() : null;
}
