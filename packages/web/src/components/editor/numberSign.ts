import { addedTo } from "@loft/plugin/host/contributed";
import { Suggestions } from "@loft/plugin/web/Suggestions";
import { findSuggestionMatch } from "@tiptap/suggestion";
import type { SuggestionMatch, Trigger } from "@tiptap/suggestion";

import { contributedNow } from "#/plugins/plugins.ts";

/** Where `#` is a sign: for a plugin that offers for it, behind a space, or behind what that plugin knows by it. */
export function findNumberSign(trigger: Trigger): SuggestionMatch {
  const offering = addedTo(contributedNow(), Suggestions).filter(({ thing }) => thing.sign === trigger.char);
  const found = offering.length === 0 ? null : findSuggestionMatch({ ...trigger, allowedPrefixes: null });
  if (found === null) {
    return null;
  }

  const { nodeBefore, pos } = trigger.$position;
  const written = nodeBefore?.text ?? "";
  const [before = ""] = /\S*$/.exec(written.slice(0, found.range.from - pos + written.length)) ?? [];
  if (before === "") {
    return found;
  }
  return offering.some(({ thing }) => thing.before?.test(before) === true)
    ? {
        ...found,
        range: { from: found.range.from - before.length, to: found.range.to },
        text: `${before}${found.text}`,
      }
    : null;
}
