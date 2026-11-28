import type { SearchQuery } from "@codemirror/search";

import {
  collectDocumentMatches,
  documentText,
  occurrenceOfMatch,
} from "#src/lib/document-search.ts";
import type { DocumentSearchMatch } from "#src/lib/document-search.ts";

interface PreviewSearchMatch {
  block: HTMLElement;
  ranges: Range[];
  text: string;
}

interface PreviewSearchResult {
  active: PreviewSearchMatch | null;
  activeBlock: HTMLElement | null;
  matches: PreviewSearchMatch[];
}

interface TextSegment {
  end: number;
  node: Text;
  start: number;
}

interface SearchableText {
  boundaries: number[];
  segments: TextSegment[];
  value: string;
}

const blockTags = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DETAILS",
  "DIV",
  "DL",
  "DT",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "SUMMARY",
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

const allHighlightsName = "markdownview-search";
const activeHighlightName = "markdownview-search-current";

// Lightning CSS does not parse ::highlight yet, so the browser installs these
// two feature rules from a runtime sheet instead of the build stylesheet.
const ensureHighlightStyles = () => {
  if (
    document.head.querySelector("style[data-markdownview-search='true']") !==
    null
  ) {
    return;
  }

  const style = document.createElement("style");
  style.dataset.markdownviewSearch = "true";
  style.textContent = `
    ::highlight(markdownview-search) {
      background-color: light-dark(#ffe7a3, #6b551e);
    }
    ::highlight(markdownview-search-current) {
      background-color: light-dark(#ffd56a, #8a681f);
    }
  `;
  document.head.append(style);
};

const topLevelBlocks = (container: HTMLElement) => {
  const root = container.querySelector(".markdown-page") ?? container;

  return [...root.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement
  );
};

const searchableText = (block: HTMLElement): SearchableText => {
  const boundaries: number[] = [];
  const segments: TextSegment[] = [];
  let value = "";

  const appendBoundary = () => {
    if (value === "" || value.endsWith("\n")) {
      return;
    }

    boundaries.push(value.length);
    value += "\n";
  };

  const visit = (node: Node) => {
    if (node instanceof Text) {
      if (node.data !== "") {
        segments.push({
          end: value.length + node.data.length,
          node,
          start: value.length,
        });
        value += node.data;
      }

      return;
    }

    if (!(node instanceof Element) || node.matches("script, style")) {
      return;
    }

    const boundary = blockTags.has(node.tagName) || node.tagName === "BR";

    if (boundary) {
      appendBoundary();
    }

    for (const child of node.childNodes) {
      visit(child);
    }

    if (boundary) {
      appendBoundary();
    }
  };

  for (const child of block.childNodes) {
    visit(child);
  }

  return { boundaries, segments, value };
};

const rangesFor = (segments: TextSegment[], from: number, to: number) => {
  const ranges: Range[] = [];

  for (const segment of segments) {
    const start = Math.max(from, segment.start);
    const end = Math.min(to, segment.end);

    if (start >= end) {
      continue;
    }

    const range = document.createRange();
    range.setStart(segment.node, start - segment.start);
    range.setEnd(segment.node, end - segment.start);
    ranges.push(range);
  }

  return ranges;
};

const collectBlockMatches = (
  block: HTMLElement,
  query: SearchQuery
): PreviewSearchMatch[] => {
  const { boundaries, segments, value } = searchableText(block);

  if (value === "") {
    return [];
  }

  return collectDocumentMatches(documentText(value), query)
    .filter(
      (match) =>
        !boundaries.some(
          (boundary) => match.from <= boundary && match.to > boundary
        )
    )
    .map((match) => ({
      block,
      ranges: rangesFor(segments, match.from, match.to),
      text: value.slice(match.from, match.to),
    }));
};

const blockLine = (block: HTMLElement) => {
  const line = Number(block.dataset.line);

  return Number.isFinite(line) ? line : 1;
};

export const collectPreviewSearch = (
  container: HTMLElement,
  query: SearchQuery,
  source: string,
  active: DocumentSearchMatch | null
): PreviewSearchResult => {
  const blocks = topLevelBlocks(container);
  const matches = blocks.flatMap((block) => collectBlockMatches(block, query));

  if (active === null) {
    return { active: null, activeBlock: null, matches };
  }

  const sourceText = documentText(source);

  if (
    active.from < 0 ||
    active.to < active.from ||
    active.to > sourceText.length
  ) {
    return { active: null, activeBlock: null, matches };
  }

  const activeLine = sourceText.lineAt(active.from).number;

  const activeBlock =
    blocks.findLast((block) => blockLine(block) <= activeLine) ?? null;

  if (activeBlock === null) {
    return { active: null, activeBlock: null, matches };
  }

  const blockMatches = matches.filter((match) => match.block === activeBlock);
  const startLine = blockLine(activeBlock);
  const openingLine = sourceText.line(Math.max(1, startLine));
  const fenced = /^\s*(?:```|~~~)/u.test(openingLine.text);
  const activeLineText = sourceText.line(activeLine).text;

  if (
    activeBlock.tagName === "PRE" &&
    /^\s*(?:```|~~~)/u.test(activeLineText)
  ) {
    return { active: null, activeBlock, matches };
  }

  if (
    !searchableText(activeBlock).value.includes(
      sourceText.sliceString(active.from, active.to)
    )
  ) {
    return { active: null, activeBlock, matches };
  }

  const blockFrom = fenced
    ? sourceText.line(Math.min(sourceText.lines, startLine + 1)).from
    : openingLine.from;

  const occurrence = occurrenceOfMatch(
    sourceText,
    query,
    { from: blockFrom, to: active.from },
    active
  );

  const activeMatch =
    blockMatches[Math.min(occurrence, Math.max(0, blockMatches.length - 1))] ??
    null;

  return { active: activeMatch, activeBlock, matches };
};

const scrollToMatch = (
  container: HTMLElement,
  match: PreviewSearchMatch | null
) => {
  const element =
    match?.ranges[0]?.startContainer.parentElement ??
    (match?.ranges[0]?.startContainer instanceof Element
      ? match.ranges[0].startContainer
      : null);

  if (!(element instanceof HTMLElement)) {
    return;
  }

  const top =
    element.getBoundingClientRect().top -
    container.getBoundingClientRect().top +
    container.scrollTop -
    12;

  container.scrollTo({ top: Math.max(0, top) });
};

export const applyPreviewSearch = (
  container: HTMLElement,
  result: PreviewSearchResult
): (() => void) => {
  for (const element of container.querySelectorAll<HTMLElement>(
    "[data-preview-search-current='true']"
  )) {
    delete element.dataset.previewSearchCurrent;
  }

  if (result.activeBlock !== null) {
    result.activeBlock.dataset.previewSearchCurrent = "true";
  }

  scrollToMatch(container, result.active);
  ensureHighlightStyles();

  const all = new Highlight();
  const current = new Highlight();

  for (const match of result.matches) {
    if (match !== result.active) {
      for (const range of match.ranges) {
        all.add(range);
      }
    }
  }

  for (const range of result.active?.ranges ?? []) {
    current.add(range);
  }

  CSS.highlights.set(allHighlightsName, all);
  CSS.highlights.set(activeHighlightName, current);

  return () => {
    CSS.highlights.delete(allHighlightsName);
    CSS.highlights.delete(activeHighlightName);
    delete result.activeBlock?.dataset.previewSearchCurrent;
  };
};
