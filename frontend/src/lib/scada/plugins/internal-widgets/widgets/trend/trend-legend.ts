/** Path segments without empty parts, so "/Plant/Area/Temp" gives three. */
export function splitPath(path: string): string[] {
  return path.split("/").filter((segment) => segment !== "");
}

/**
 * Ways to show a path in less space, longest first. The end of a path is
 * what tells two variables apart, so leading segments go first:
 * "/A/B/C/D" → "/A/B/C/D", "…/B/C/D", "…/C/D", "…/D".
 */
export function pathCandidates(path: string): string[] {
  const segments = splitPath(path);
  if (segments.length === 0) return [path];
  const lead = path.startsWith("/") ? "/" : "";
  const candidates = [lead + segments.join("/")];
  for (let keep = segments.length - 1; keep >= 1; keep -= 1) {
    candidates.push(`…/${segments.slice(-keep).join("/")}`);
  }
  return candidates;
}

/**
 * The longest candidate that fits `maxWidth`, measured with `measure`. When
 * nothing fits, the shortest one is returned and CSS clips its end.
 */
export function fitPath(
  path: string,
  maxWidth: number,
  measure: (text: string) => number,
): string {
  const candidates = pathCandidates(path);
  for (const candidate of candidates) {
    if (measure(candidate) <= maxWidth) return candidate;
  }
  return candidates[candidates.length - 1];
}
