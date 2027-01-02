import { PAGES, PARTS_ON } from "@loft/domain/settingsPages";
import type { KnownPageName } from "@loft/domain/settingsPages";
import type { Thread } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { makeSettingsToRead, pagesInWords } from "./settingsToRead.ts";

const MOST_FOUND = 10;
export const FOR_SETTINGS = "settings of Loft: finding one to link to, and proposing a change to the person";

const pageNames = Object.keys(PAGES).filter((name): name is KnownPageName => Object.hasOwn(PAGES, name));
const ALL = pageNames.flatMap((page) =>
  PARTS_ON[page].map((part) => ({
    page,
    part,
    name: SearchWords.fold(part.title),
    text: SearchWords.fold([PAGES[page].title, part.title, part.description ?? "", part.words ?? ""].join(" ")),
  })),
);

/** Those that have most of the words, where one in the name of a setting counts for more. */
const foundBy = (query: string) => {
  const words = SearchWords.of(query);
  return ALL.map(({ page, part, name, text }) => ({
    page,
    part,
    score: words.reduce((sum, word) => sum + (name.includes(word) ? 3 : text.includes(word) ? 2 : 0), 0),
  }))
    .filter(({ score }) => score > 0)
    .toSorted((one, other) => other.score - one.score)
    .slice(0, MOST_FOUND);
};

/** Lets an agent find settings by words, with what they say for its project. */
export const makeFindSettings = Effect.fn("makeFindSettings")(function* ({
  id: threadId,
  projectId,
}: Pick<Thread, "id" | "projectId">) {
  const settings = yield* makeSettingsToRead(projectId);

  return Tool.own({
    name: "find_settings",
    rareFor: FOR_SETTINGS,
    description:
      "Find settings of Loft by words: what each does, what it is now for this project and which place says so, and its link. Put the link into your text to let the person open the setting. Without words you get the list of pages.",
    input: Schema.Struct({
      words: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "In English, as the settings are" })),
    }),
    resumable: true,
    readOnly: true,
    run: Effect.fnUntraced(
      function* ({ words }, { callId }) {
        if (words === undefined) {
          return pagesInWords;
        }
        const found = yield* Effect.forEach(foundBy(words), ({ page, part }) =>
          settings.line({ at: { _tag: "Everywhere" }, page, row: part.id }, part, { threadId, callId }),
        );
        return found.length === 0
          ? "No setting has these words. Without words you get the list of pages."
          : found.join("\n");
      },
      Effect.catchTag("NotFound", Tool.toFailure),
    ),
  });
});
