import { describe, expect, it } from "vitest";
import { renderSummary } from "./summary";

describe("renderSummary", () => {
  it("fills nested paths", () => {
    expect(
      renderSummary("{target.host}:{target.port}", {
        target: { host: "10.0.0.5", port: 9000 },
      }),
    ).toBe("10.0.0.5:9000");
  });

  it("shows the first value of a list and how many more there are", () => {
    const config = {
      variables: [
        { path: "/plant/a" },
        { path: "/plant/b" },
        { path: "/plant/c" },
      ],
    };
    expect(renderSummary("{variables.path}", config)).toBe("/plant/a +2");
    expect(
      renderSummary("{inputs.values} → {outputs.result}", {
        inputs: { values: ["/a", "/b"] },
        outputs: { result: "/sum" },
      }),
    ).toBe("/a +1 → /sum");
  });

  it("returns null without a template or without any value", () => {
    expect(renderSummary(undefined, { a: 1 })).toBeNull();
    expect(renderSummary("{target.host}", {})).toBeNull();
    expect(renderSummary("{variables.path}", { variables: [] })).toBeNull();
  });

  it("keeps false and zero values", () => {
    expect(renderSummary("{clamp} {offset}", { clamp: false, offset: 0 })).toBe(
      "false 0",
    );
  });
});
