import { describe, expect, it } from "vitest";
import { fitPath, pathCandidates, splitPath } from "./trend-legend";

const byLength = (text: string) => text.length;

describe("trend tooltip paths", () => {
  it("splits paths ignoring empty segments", () => {
    expect(splitPath("/Plant/Area//Temp/")).toEqual(["Plant", "Area", "Temp"]);
  });

  it("drops leading segments first", () => {
    expect(pathCandidates("/A/B/C/D")).toEqual([
      "/A/B/C/D",
      "…/B/C/D",
      "…/C/D",
      "…/D",
    ]);
  });

  it("keeps short paths as they are", () => {
    expect(pathCandidates("/Temp")).toEqual(["/Temp"]);
    expect(pathCandidates("Area/Temp")).toEqual(["Area/Temp", "…/Temp"]);
    expect(pathCandidates("")).toEqual([""]);
  });

  it("returns the longest candidate that fits", () => {
    const path = "/Plant/Line 2/Motor/Temp";
    expect(fitPath(path, 100, byLength)).toBe(path);
    expect(fitPath(path, 20, byLength)).toBe("…/Line 2/Motor/Temp");
    expect(fitPath(path, 13, byLength)).toBe("…/Motor/Temp");
    expect(fitPath(path, 6, byLength)).toBe("…/Temp");
    expect(fitPath(path, 2, byLength)).toBe("…/Temp");
  });

  it("tells apart variables with the same name", () => {
    expect(fitPath("/Plant/Line 1/Motor/Temp", 20, byLength)).not.toBe(
      fitPath("/Plant/Line 2/Motor/Temp", 20, byLength),
    );
  });
});
