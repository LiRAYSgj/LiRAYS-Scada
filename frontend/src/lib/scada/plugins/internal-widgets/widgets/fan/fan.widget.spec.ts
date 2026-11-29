import { describe, expect, it } from "vitest";
import type { PlantAssetNodeData } from "$lib/features/graph/assets/types";
import { getBindingNumericRange } from "$lib/scada/plugins/internal-widgets/runtime/widget-runtime";
import { FAN_DEFAULT_RANGE, resolveFanSpin } from "./fan.widget";

function fanData(min?: number, max?: number): PlantAssetNodeData {
  return {
    assetKind: "fan",
    title: "Fan",
    sourceNode: { id: "tag-1", name: "Speed", path: "/Speed", kind: "tag" },
    bindings: {
      speed: [
        { id: "tag-1", name: "Speed", path: "/Speed", kind: "tag", min, max },
      ],
    },
  } as PlantAssetNodeData;
}

describe("fan range", () => {
  it("falls back to -100..100 when the variable has no min/max", () => {
    expect(
      getBindingNumericRange(fanData(), "speed", FAN_DEFAULT_RANGE),
    ).toEqual({ min: -100, max: 100 });
  });

  it("uses the variable's min/max when configured", () => {
    expect(
      getBindingNumericRange(fanData(0, 1500), "speed", FAN_DEFAULT_RANGE),
    ).toEqual({ min: 0, max: 1500 });
  });
});

describe("resolveFanSpin", () => {
  it("spins at full speed at the variable's max, not at 100", () => {
    const range = { min: 0, max: 1500 };
    expect(resolveFanSpin(1500, range).durationSeconds).toBeCloseTo(0.45);
    expect(resolveFanSpin(100, range).durationSeconds).toBeGreaterThan(2.5);
    expect(resolveFanSpin(1500, range).spinClass).toBe("spin-ccw");
  });

  it("keeps the -100..100 behaviour by default", () => {
    expect(resolveFanSpin(100, FAN_DEFAULT_RANGE).durationSeconds).toBeCloseTo(
      0.45,
    );
    expect(resolveFanSpin(-100, FAN_DEFAULT_RANGE).spinClass).toBe("spin-cw");
    expect(resolveFanSpin(0, FAN_DEFAULT_RANGE).spinClass).toBe("");
    expect(resolveFanSpin(undefined, FAN_DEFAULT_RANGE).spinClass).toBe("");
  });
});
