import { expect, it } from "vite-plus/test";

import type { MessageDraft } from "#/message/drafts.ts";
import { withQuoted } from "#/message/quoted.ts";

const cited = (key: string, comment = "") => ({ key, id: `thread/1/text/${key}`, label: key, comment });
const draft: MessageDraft = { document: null, files: [], citations: [cited("a"), cited("b", "Why?")] };

it("says something else of the one that is meant, and leaves the others", () => {
  expect(withQuoted(draft, "a", { comment: "Since when?" }).citations).toEqual([
    cited("a", "Since when?"),
    cited("b", "Why?"),
  ]);
  expect(withQuoted(draft, "a", undefined).citations).toEqual([cited("b", "Why?")]);
  expect(withQuoted(draft, "c", undefined).citations).toEqual(draft.citations);
});
