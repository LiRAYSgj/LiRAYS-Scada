import { describe, expect, it } from "vitest";
import type { PlantAssetNodeData } from "$lib/features/graph/assets/types";
import {
  formatTagValue,
  getBindingNumericRange,
  getBindingTags,
  getBindingValues,
  resolveNumericRange,
  toPercentInRange,
  toSignedRatioInRange,
} from "./widget-runtime";

describe("resolveNumericRange", () => {
  it("uses default 0-100 when both min and max are missing", () => {
    expect(resolveNumericRange(undefined, undefined)).toEqual({
      min: 0,
      max: 100,
    });
  });

  it("uses min and derives max as min + 100 when max is missing", () => {
    expect(resolveNumericRange(20, undefined)).toEqual({ min: 20, max: 120 });
  });

  it("uses max and derives min as max - 100 when min is missing", () => {
    expect(resolveNumericRange(undefined, 80)).toEqual({ min: -20, max: 80 });
  });

  it("uses the widget fallback when both min and max are missing", () => {
    expect(
      resolveNumericRange(undefined, undefined, { min: -100, max: 100 }),
    ).toEqual({ min: -100, max: 100 });
  });

  it("ignores the fallback when the variable has min/max", () => {
    expect(resolveNumericRange(0, 1500, { min: -100, max: 100 })).toEqual({
      min: 0,
      max: 1500,
    });
  });

  it("keeps provided min/max and normalizes order", () => {
    expect(resolveNumericRange(10, 90)).toEqual({ min: 10, max: 90 });
    expect(resolveNumericRange(90, 10)).toEqual({ min: 10, max: 90 });
  });
});

describe("toPercentInRange", () => {
  it("maps numeric value into clamped percentage", () => {
    expect(toPercentInRange(50, { min: 0, max: 100 })).toBe(50);
    expect(toPercentInRange(200, { min: 0, max: 100 })).toBe(100);
    expect(toPercentInRange(-20, { min: 0, max: 100 })).toBe(0);
  });
});

describe("toSignedRatioInRange", () => {
  it("scales positive values against max and negative against min", () => {
    const range = { min: -50, max: 200 };
    expect(toSignedRatioInRange(100, range)).toBe(0.5);
    expect(toSignedRatioInRange(-25, range)).toBe(-0.5);
    expect(toSignedRatioInRange(0, range)).toBe(0);
  });

  it("clamps into the range and treats missing values as stopped", () => {
    expect(toSignedRatioInRange(3000, { min: 0, max: 1500 })).toBe(1);
    expect(toSignedRatioInRange(-10, { min: 0, max: 1500 })).toBe(0);
    expect(toSignedRatioInRange(undefined, { min: -100, max: 100 })).toBe(0);
  });
});

describe("getBindingNumericRange", () => {
  it("resolves from first binding tag metadata", () => {
    const data = {
      assetKind: "slider",
      title: "Test",
      sourceNode: { id: "tag-1", name: "Tag", path: "/Tag", kind: "tag" },
      bindings: {
        command: [
          {
            id: "tag-1",
            name: "Tag",
            path: "/Tag",
            kind: "tag",
            min: 10,
            max: 40,
          },
        ],
      },
    } as PlantAssetNodeData;

    expect(getBindingNumericRange(data, "command")).toEqual({
      min: 10,
      max: 40,
    });
  });

  it("falls back to default when no metadata is present", () => {
    const data = {
      assetKind: "slider",
      title: "Test",
      sourceNode: { id: "tag-1", name: "Tag", path: "/Tag", kind: "tag" },
      bindings: {
        command: [
          {
            id: "tag-1",
            name: "Tag",
            path: "/Tag",
            kind: "tag",
          },
        ],
      },
    } as PlantAssetNodeData;

    expect(getBindingNumericRange(data, "command")).toEqual({
      min: 0,
      max: 100,
    });
  });
});

describe("formatTagValue", () => {
  function widget(
    dataType: string,
    widgetConfig?: Record<string, unknown>,
  ): PlantAssetNodeData {
    return {
      assetKind: "gauge",
      title: "Test",
      sourceNode: { id: "tag-1", name: "Tag", path: "/Tag", kind: "tag" },
      bindings: {
        value: [
          { id: "tag-1", name: "Tag", path: "/Tag", kind: "tag", dataType },
        ],
      },
      widgetConfig,
    } as PlantAssetNodeData;
  }

  it("shows float values with 2 decimal places by default", () => {
    const data = widget("VAR_DATA_TYPE_FLOAT");
    expect(formatTagValue(data, "value", 12.34567)).toBe("12.35");
    expect(formatTagValue(data, "value", 3)).toBe("3.00");
  });

  it("uses the configured decimal places, clamped to 0-10", () => {
    const value = 1.123456789012345;
    expect(
      formatTagValue(
        widget("VAR_DATA_TYPE_FLOAT", { decimalPlaces: 0 }),
        "value",
        value,
      ),
    ).toBe("1");
    expect(
      formatTagValue(
        widget("VAR_DATA_TYPE_FLOAT", { decimalPlaces: 4 }),
        "value",
        value,
      ),
    ).toBe("1.1235");
    expect(
      formatTagValue(
        widget("VAR_DATA_TYPE_FLOAT", { decimalPlaces: 25 }),
        "value",
        value,
      ),
    ).toBe("1.1234567890");
    expect(
      formatTagValue(
        widget("VAR_DATA_TYPE_FLOAT", { decimalPlaces: -3 }),
        "value",
        value,
      ),
    ).toBe("1");
    expect(
      formatTagValue(
        widget("VAR_DATA_TYPE_FLOAT", { decimalPlaces: "x" }),
        "value",
        value,
      ),
    ).toBe("1.12");
  });

  it("keeps integer variables and non-numeric values unchanged", () => {
    expect(formatTagValue(widget("VAR_DATA_TYPE_INTEGER"), "value", 42)).toBe(
      "42",
    );
    expect(formatTagValue(widget("VAR_DATA_TYPE_TEXT"), "value", "on")).toBe(
      "on",
    );
    expect(
      formatTagValue(widget("VAR_DATA_TYPE_FLOAT"), "value", undefined),
    ).toBe("--");
  });
});

describe("multiple binding helpers", () => {
  const tag = (id: string) => ({
    id,
    name: id,
    path: `/${id}`,
    kind: "tag" as const,
  });
  const data = {
    assetKind: "trend",
    title: "Trend",
    sourceNode: tag("a"),
    bindings: {
      values: [tag("a"), tag("b"), { ...tag("f"), kind: "folder" as const }],
    },
    liveValues: { values: [1, undefined], single: 7 },
  } as unknown as PlantAssetNodeData;

  it("returns the values of every bound variable, in order", () => {
    expect(getBindingValues(data, "values")).toEqual([1, undefined]);
    expect(getBindingValues(data, "single")).toEqual([7]);
    expect(getBindingValues(data, "missing")).toEqual([]);
  });

  it("returns only variable tags, in binding order", () => {
    expect(getBindingTags(data, "values").map((t) => t.id)).toEqual(["a", "b"]);
  });
});
