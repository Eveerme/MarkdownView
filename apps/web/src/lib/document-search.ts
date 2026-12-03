import type { SearchQuery } from "@codemirror/search";
import { Text } from "@codemirror/state";

export interface DocumentSearchMatch {
  from: number;
  to: number;
}

export interface SearchSnapshot {
  active: DocumentSearchMatch | null;
  /** Null while the workspace holds no document. */
  documentId: string | null;
  query: SearchQuery;
}

/** Match the line separation and offsets used by an EditorState document. */
export const documentText = (source: string) =>
  Text.of(source.split(/\r\n?|\n/u));

export const collectDocumentMatches = (
  text: Text,
  query: SearchQuery
): DocumentSearchMatch[] => {
  const matches: DocumentSearchMatch[] = [];

  try {
    const cursor = query.getCursor(text);

    for (let step = cursor.next(); step.done !== true; step = cursor.next()) {
      matches.push({ from: step.value.from, to: step.value.to });
    }
  } catch {
    // An invalid regular expression has no matches.
  }

  return matches;
};

/** The active match's ordinal among source matches inside a preview block. */
export const occurrenceOfMatch = (
  text: Text,
  query: SearchQuery,
  range: DocumentSearchMatch,
  active: DocumentSearchMatch
): number => {
  let occurrence = 0;

  try {
    const cursor = query.getCursor(text, range.from, active.from);

    for (let step = cursor.next(); step.done !== true; step = cursor.next()) {
      occurrence += 1;
    }
  } catch {
    // An invalid regular expression cannot identify a preview occurrence.
  }

  return occurrence;
};
