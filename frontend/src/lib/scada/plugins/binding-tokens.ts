import type { WidgetConfigFieldSchema } from "./types";

/**
 * Variable tokens in widget text: `{{1}}`, `{{2}}`... name the variables of a
 * multiple binding by position (1-based). A config field opts in with
 * `tokensFromBinding` (see `WidgetConfigFieldSchema`); the inspector then
 * offers the tokens and keeps them pointing at the same variables when one is
 * removed. `{{?}}` marks a token whose variable was removed.
 */

const TOKEN_PATTERN = /\{\{\s*(\d+|\?)\s*\}\}/g;

/** Text of the token for the variable at 1-based `position`. */
export function bindingToken(position: number): string {
  return `{{${position}}}`;
}

/**
 * Text after removing the variable at 1-based `position`: its tokens become
 * `{{?}}` and later tokens move down by one, so each still names its variable.
 */
export function renumberTokensAfterRemoval(
  text: string,
  position: number,
): string {
  return text.replace(TOKEN_PATTERN, (match, raw: string) => {
    if (raw === "?") return match;
    const index = Number(raw);
    if (index === position) return "{{?}}";
    if (index > position) return bindingToken(index - 1);
    return match;
  });
}

/**
 * Widget config after removing the variable at 1-based `position` of
 * `bindingKey`: every field that takes that binding's tokens is renumbered
 * (see `renumberTokensAfterRemoval`). Returns `config` itself when nothing
 * changes.
 */
export function renumberConfigTokensAfterRemoval(
  schema: readonly WidgetConfigFieldSchema[] | undefined,
  config: Record<string, unknown> | undefined,
  bindingKey: string,
  position: number,
): Record<string, unknown> | undefined {
  const fields = (schema ?? []).filter(
    (field) => field.tokensFromBinding === bindingKey,
  );
  if (!config || position < 1 || fields.length === 0) return config;
  const next = { ...config };
  for (const field of fields) {
    const text = next[field.key];
    if (typeof text === "string") {
      next[field.key] = renumberTokensAfterRemoval(text, position);
    }
  }
  return next;
}

/**
 * Replaces tokens in rendered HTML with `replace(position)` (`null` for
 * `{{?}}`). Only text between tags is touched, never attributes, and text
 * inside `<code>` / `<pre>` is left as written. `replace` must return safe HTML.
 */
export function replaceTokensInHtml(
  html: string,
  replace: (position: number | null, token: string) => string,
): string {
  let codeDepth = 0;
  return html
    .split(/(<[^>]*>)/)
    .map((part) => {
      if (part.startsWith("<")) {
        if (/^<(code|pre)[\s>]/i.test(part)) codeDepth += 1;
        else if (/^<\/(code|pre)>/i.test(part))
          codeDepth = Math.max(0, codeDepth - 1);
        return part;
      }
      if (codeDepth > 0) return part;
      return part.replace(TOKEN_PATTERN, (token, raw: string) =>
        replace(raw === "?" ? null : Number(raw), token),
      );
    })
    .join("");
}
