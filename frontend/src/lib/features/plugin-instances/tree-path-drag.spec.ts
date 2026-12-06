import { describe, expect, it } from "vitest";
import {
  acceptsVariable,
  appendUniquePaths,
  folderPattern,
  variableTypeOf,
} from "./tree-path-drag";

describe("folderPattern", () => {
  it("matches everything below a folder, including the root", () => {
    expect(folderPattern("/plant/line1")).toBe("/plant/line1/**");
    expect(folderPattern("/plant/")).toBe("/plant/**");
    expect(folderPattern("/")).toBe("/**");
  });
});

describe("variableTypeOf", () => {
  it("maps tree data types and ignores unknown ones", () => {
    expect(variableTypeOf("VAR_DATA_TYPE_FLOAT")).toBe("float");
    expect(variableTypeOf("VAR_DATA_TYPE_BOOLEAN")).toBe("boolean");
    expect(variableTypeOf("VAR_DATA_TYPE_UNSPECIFIED")).toBeNull();
    expect(variableTypeOf(undefined)).toBeNull();
  });
});

describe("acceptsVariable", () => {
  it("rejects only known types outside the accepted list", () => {
    expect(acceptsVariable(["float", "integer"], "integer")).toBe(true);
    expect(acceptsVariable(["float", "integer"], "boolean")).toBe(false);
    expect(acceptsVariable(["float"], null)).toBe(true);
    expect(acceptsVariable(undefined, "text")).toBe(true);
    expect(acceptsVariable([], "text")).toBe(true);
  });
});

describe("appendUniquePaths", () => {
  it("keeps the existing order and skips duplicates", () => {
    expect(
      appendUniquePaths(["/a", "/b"], ["/b", "/c", "/c", "/a", "/d"]),
    ).toEqual(["/a", "/b", "/c", "/d"]);
  });
});
