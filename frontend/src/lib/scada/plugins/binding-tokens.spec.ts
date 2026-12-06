import { describe, expect, it } from "vitest";
import {
  bindingToken,
  renumberConfigTokensAfterRemoval,
  renumberTokensAfterRemoval,
  replaceTokensInHtml,
} from "./binding-tokens";

describe("binding tokens", () => {
  it("formats a token", () => {
    expect(bindingToken(3)).toBe("{{3}}");
  });

  it("renumbers tokens after a variable is removed", () => {
    expect(
      renumberTokensAfterRemoval("a {{1}} b {{2}} c {{3}} d {{ 2 }} {{?}}", 2),
    ).toBe("a {{1}} b {{?}} c {{2}} d {{?}} {{?}}");
  });

  it("renumbers only the fields that take the binding's tokens", () => {
    const schema = [
      {
        key: "content",
        label: "Content",
        type: "textarea" as const,
        tokensFromBinding: "variables",
      },
      { key: "note", label: "Note", type: "textarea" as const },
    ];
    expect(
      renumberConfigTokensAfterRemoval(
        schema,
        { content: "{{1}} {{2}}", note: "{{2}}" },
        "variables",
        1,
      ),
    ).toEqual({ content: "{{?}} {{1}}", note: "{{2}}" });
  });

  it("replaces tokens only in text, not attributes or code", () => {
    const html =
      '<p title="{{1}}">x {{1}} <code>{{1}}</code> <pre><code>{{2}}</code></pre> {{?}}</p>';
    expect(
      replaceTokensInHtml(html, (position) => `[${position ?? "-"}]`),
    ).toBe(
      '<p title="{{1}}">x [1] <code>{{1}}</code> <pre><code>{{2}}</code></pre> [-]</p>',
    );
  });
});
