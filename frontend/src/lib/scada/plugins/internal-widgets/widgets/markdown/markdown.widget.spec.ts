import { describe, expect, it } from "vitest";
import type { PlantAssetNodeData } from "$lib/features/graph/assets/types";
import { renderMarkdown } from "./markdown.widget";

function markdownData(
  overrides: Partial<PlantAssetNodeData> = {},
): PlantAssetNodeData {
  return {
    assetKind: "markdown",
    title: "Markdown",
    interactionMode: "runtime",
    bindings: {
      variables: [
        {
          id: "t1",
          name: "Level",
          path: "/Tank/Level",
          kind: "tag",
          dataType: "VAR_DATA_TYPE_FLOAT",
          unit: "%",
        },
        {
          id: "t2",
          name: "Count",
          path: "/Count",
          kind: "tag",
          dataType: "VAR_DATA_TYPE_INTEGER",
        },
        {
          id: "t3",
          name: "Batch",
          path: "/Batch",
          kind: "tag",
          dataType: "VAR_DATA_TYPE_TEXT",
        },
      ],
    },
    liveValues: { variables: [42.345, 7, "<b>*L-1*</b>"] },
    widgetConfig: { decimalPlaces: 1 },
    ...overrides,
  } as PlantAssetNodeData;
}

describe("markdown variables", () => {
  it("shows formatted values with units", () => {
    const html = renderMarkdown(markdownData(), "Level **{{1}}**, count {{2}}");
    expect(html).toContain(
      '<strong><span class="md-var">42.3 %</span></strong>',
    );
    expect(html).toContain('<span class="md-var">7</span>');
  });

  it("escapes values instead of parsing them", () => {
    const html = renderMarkdown(markdownData(), "Batch {{3}}");
    expect(html).toContain("&lt;b&gt;*L-1*&lt;/b&gt;");
    expect(html).not.toContain("<b>");
  });

  it("shows a dash while a value has not arrived", () => {
    const data = markdownData({ liveValues: { variables: [undefined, 7] } });
    expect(renderMarkdown(data, "{{1}}")).toContain("md-var-empty");
  });

  it("marks tokens with no variable in the editor and hides them at runtime", () => {
    expect(
      renderMarkdown(markdownData({ interactionMode: "editor" }), "{{9}}"),
    ).toContain('md-var-missing" title="No variable for this token">{{9}}');
    expect(renderMarkdown(markdownData(), "{{9}}")).toContain(
      '<span class="md-var md-var-empty">—</span>',
    );
  });
});
