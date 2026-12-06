import { marked } from "marked";
import {
  PlantAssetKind,
  type PlantAssetNodeData,
} from "$lib/features/graph/assets/types";
import {
  DECIMAL_PLACES_DEFAULT_CONFIG,
  DECIMAL_PLACES_FIELD,
  declareInternalCustomElementWidget,
  escapeHtml,
  formatValueForTag,
  getBindingValues,
  getWidgetConfigValue,
} from "$lib/scada/plugins/internal-widgets/runtime/widget-runtime";
import { replaceTokensInHtml } from "$lib/scada/plugins/binding-tokens";
import styles from "./markdown.widget.css?raw";

const DEFAULT_CONTENT = "# Markdown\nWrite *formatted* text here.";
/** Binding whose variables the content shows as `{{1}}`, `{{2}}`... */
export const MARKDOWN_VARIABLES_KEY = "variables";
/** Most variables one markdown widget accepts. */
export const MAX_MARKDOWN_VARIABLES = 20;
/** Shown for a variable with no value yet, or a token with no variable at runtime. */
const NO_VALUE = "—";
/** Parsed content is cached so live value updates do not re-run `marked`. */
const PARSE_CACHE_SIZE = 32;

function sanitizeHref(rawHref: string): string {
  const trimmed = rawHref.trim();
  if (!trimmed) {
    return "#";
  }
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) {
    return escapeHtml(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    ) {
      return escapeHtml(trimmed);
    }
  } catch {
    return "#";
  }
  return "#";
}

const renderer = new marked.Renderer();

renderer.link = ({ href, title, text }) => {
  const safeHref = sanitizeHref(href ?? "");
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
  return `<a href="${safeHref}"${titleAttr} target="_blank" rel="noreferrer">${text}</a>`;
};

renderer.html = ({ text }) => escapeHtml(text ?? "");

const parseCache = new Map<string, string>();

function parseMarkdown(content: string): string {
  const cached = parseCache.get(content);
  if (cached !== undefined) return cached;
  const html = content.trim()
    ? (marked.parse(escapeHtml(content), {
        gfm: true,
        breaks: true,
        renderer,
      }) as string)
    : '<p class="markdown-empty">No content</p>';
  if (parseCache.size >= PARSE_CACHE_SIZE) {
    const oldest = parseCache.keys().next().value;
    if (oldest !== undefined) parseCache.delete(oldest);
  }
  parseCache.set(content, html);
  return html;
}

/**
 * Markdown HTML of `content` with each `{{n}}` replaced by the formatted value
 * (and unit) of the n-th bound variable. Values are parsed as text, never as
 * markdown or HTML. Tokens with no variable stay visible in the editor and
 * show `—` at runtime.
 */
export function renderMarkdown(
  data: PlantAssetNodeData,
  content: string,
): string {
  const tags = data.bindings?.[MARKDOWN_VARIABLES_KEY] ?? [];
  const values = getBindingValues(data, MARKDOWN_VARIABLES_KEY);
  const editing = data.interactionMode === "editor";
  return replaceTokensInHtml(parseMarkdown(content), (position, token) => {
    const tag = position === null ? undefined : tags[position - 1];
    if (!tag) {
      return editing
        ? `<span class="md-var md-var-missing" title="No variable for this token">${escapeHtml(token)}</span>`
        : `<span class="md-var md-var-empty">${NO_VALUE}</span>`;
    }
    const value = values[position! - 1];
    if (value === undefined) {
      return `<span class="md-var md-var-empty">${NO_VALUE}</span>`;
    }
    const text = formatValueForTag(data, tag, value);
    const unit = typeof value === "number" && tag.unit ? ` ${tag.unit}` : "";
    return `<span class="md-var">${escapeHtml(text + unit)}</span>`;
  });
}

export const markdownWidget = declareInternalCustomElementWidget({
  manifest: {
    type: PlantAssetKind.MARKDOWN,
    displayName: "Markdown",
    version: "1.0.0",
    apiVersion: "1",
    primaryBindingKey: "",
    bindings: [
      {
        key: MARKDOWN_VARIABLES_KEY,
        label: "Variables",
        access: "read",
        dataTypes: [
          "VAR_DATA_TYPE_INTEGER",
          "VAR_DATA_TYPE_FLOAT",
          "VAR_DATA_TYPE_TEXT",
          "VAR_DATA_TYPE_BOOLEAN",
        ],
        multiple: true,
        maxItems: MAX_MARKDOWN_VARIABLES,
      },
    ],
    configSchema: [
      {
        key: "content",
        label: "Content",
        type: "textarea",
        maxLength: 10000,
        placeholder: "# Title\\nWrite markdown content...",
        description:
          "Show a variable's value with {{1}}, {{2}}... (its position in Variables).",
        tokensFromBinding: MARKDOWN_VARIABLES_KEY,
      },
      DECIMAL_PLACES_FIELD,
    ],
    defaultConfig: {
      content: DEFAULT_CONTENT,
      ...DECIMAL_PLACES_DEFAULT_CONFIG,
    },
    capabilities: {
      keepAspectRatio: false,
      minWidth: 180,
      minHeight: 120,
    },
  },
  tagName: "lirays-widget-markdown",
  styles,
  render: (data) => {
    const content = String(
      getWidgetConfigValue(data, "content", DEFAULT_CONTENT),
    );
    return {
      bodyHtml: `<div class="panel markdown-panel">${renderMarkdown(data, content)}</div>`,
    };
  },
});
