import { getFiletypeFromFileName, getSharedHighlighter } from "@pierre/diffs";
import type { DiffsHighlighter, SupportedLanguages } from "@pierre/diffs";

import { CODE_THEMES } from "#/text/codeTheme.ts";

export { CODE_THEMES } from "#/text/codeTheme.ts";

/** A highlighter with the language it has for one asked for, which is plain text for an unknown one. */
interface Grammar {
  readonly highlighter: DiffsHighlighter;
  readonly lang: SupportedLanguages;
}

const highlighters = new Map<string, Promise<Grammar>>();

export function highlighterFor(language: string): Promise<Grammar> {
  const loaded = highlighters.get(language);
  if (loaded !== undefined) {
    return loaded;
  }
  // One that it does not know is rejected.
  const loading = getSharedHighlighter({ themes: Object.values(CODE_THEMES), langs: [language] })
    .then((highlighter) => ({ highlighter, lang: language }))
    .catch((error: unknown) => {
      if (language === "text") {
        throw error;
      }
      return highlighterFor("text");
    });
  highlighters.set(language, loading);
  return loading;
}

export const languageOf = (path: string): string => getFiletypeFromFileName(path);
