import { CommentedLines } from "@loft/domain/LineComment";
import { loadedFrom } from "@loft/ui/patch";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { patchOf } from "../client/patchOf.ts";
import { placedIn, toSend } from "../client/reviewing.ts";
import type { Pending } from "../client/reviewing.ts";
import { AccountId } from "../contract/Forge.ts";
import type { PullFile } from "../contract/Forge.ts";

const file = (patch: string): PullFile => ({
  path: "tides.ts",
  from: null,
  kind: "Modified",
  added: 1,
  removed: 0,
  patch,
});
const loadedOf = (patch: string) => {
  const one = file(patch);
  return new Map([[one.path, loadedFrom(one, { text: patchOf(one), isTooLong: false })]]);
};
const lines = Schema.decodeSync(CommentedLines)({
  of: { _tag: "Mentioned", mention: "[@#12](loft:coding/pull/ann/acme/app/12)" },
  path: "tides.ts",
  first: { side: "new", number: 2 },
  last: { side: "new", number: 2 },
  lines: [{ old: null, new: 2, text: "const high = 2;" }],
  count: 1,
  above: [],
  below: [],
});
const pending: Pending = { ...lines, key: "one", comment: "Why 2?", commit: "old", from: null };
const pull = {
  ref: { accountId: AccountId.make("ann"), repository: "acme/app", kind: "pull", number: 12 },
  commit: "new",
} as const;
const draft = { verdict: "approve", body: "Well done", comments: [pending] } as const;

it("sends a comment to the lines that it is about, wherever these are after new commits", () => {
  const placed = placedIn(
    [pending],
    "new",
    loadedOf("@@ -1,2 +1,4 @@\n const sea = 1;\n+// Tides\n+const high = 2;\n const low = 0;"),
  );
  expect(toSend(pull, draft, placed)).toMatchObject({
    commit: "new",
    body: "Well done",
    comments: [{ body: "Why 2?", code: { commit: "new", path: "tides.ts", last: { side: "new", number: 3 } } }],
  });
});

it("puts one whose lines are gone into the text, and loses none", () => {
  const placed = placedIn(
    [pending],
    "new",
    loadedOf("@@ -1,2 +1,3 @@\n const sea = 1;\n+const high = tide();\n const low = 0;"),
  );
  expect(toSend(pull, draft, placed)).toMatchObject({ body: "Well done\n\n`tides.ts:2`: Why 2?", comments: [] });
});
