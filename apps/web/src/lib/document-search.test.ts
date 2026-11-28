import { SearchQuery } from "@codemirror/search";
import { Text } from "@codemirror/state";
import { describe, expect, it } from "vite-plus/test";

import {
  collectDocumentMatches,
  documentText,
  occurrenceOfMatch,
} from "#src/lib/document-search.ts";

const text = Text.of(["Markdown markdown MARKDOWN"]);

describe("document search", () => {
  it("finds literal matches without case sensitivity by default", () => {
    const query = new SearchQuery({ search: "markdown" });

    expect(collectDocumentMatches(text, query)).toStrictEqual([
      { from: 0, to: 8 },
      { from: 9, to: 17 },
      { from: 18, to: 26 },
    ]);
  });

  it("honors whole-word matching", () => {
    const document = Text.of(["cat concatenate cat"]);
    const query = new SearchQuery({ search: "cat", wholeWord: true });

    expect(collectDocumentMatches(document, query)).toStrictEqual([
      { from: 0, to: 3 },
      { from: 16, to: 19 },
    ]);
  });

  it("finds regular-expression matches", () => {
    const document = Text.of(["one 12 two 345"]);
    const query = new SearchQuery({ regexp: true, search: "\\d+" });

    expect(collectDocumentMatches(document, query)).toStrictEqual([
      { from: 4, to: 6 },
      { from: 11, to: 14 },
    ]);
  });

  it("treats an invalid regular expression as having no matches", () => {
    const query = new SearchQuery({ regexp: true, search: "[" });

    expect(collectDocumentMatches(text, query)).toStrictEqual([]);
  });

  it("uses the editor's normalized offsets for CRLF documents", () => {
    const document = documentText("one\r\ntwo");
    const query = new SearchQuery({ search: "two" });

    expect(document.lineAt(4).number).toBe(2);
    expect(collectDocumentMatches(document, query)).toStrictEqual([
      { from: 4, to: 7 },
    ]);
  });

  it("counts earlier matches inside the preview block", () => {
    const document = Text.of(["Markdown **Markdown** and markdown"]);
    const query = new SearchQuery({ search: "markdown" });
    const matches = collectDocumentMatches(document, query);
    const active = matches.at(-1);

    if (active === undefined) {
      throw new Error("Expected three matches");
    }

    expect(active).toStrictEqual({ from: 26, to: 34 });
    expect(
      occurrenceOfMatch(document, query, { from: 0, to: 34 }, active)
    ).toBe(2);
  });
});
