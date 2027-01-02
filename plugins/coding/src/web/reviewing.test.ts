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

it("keeps a comment on a file with the file while that has changes, and names it in the text after", () => {
  const { of } = lines;
  const onFile: Pending = {
    _tag: "File",
    of,
    path: "tides.ts",
    key: "two",
    comment: "Split it",
    commit: "old",
    from: null,
  };
  const there = placedIn([onFile], "new", loadedOf("@@ -1 +1 @@\n-const sea = 1;\n+const sea = 2;"));
  expect(toSend(pull, draft, there).comments).toEqual([
    { body: "Split it", code: { _tag: "File", commit: "new", path: "tides.ts", from: null } },
  ]);
  const gone = placedIn([onFile], "new", new Map());
  expect(toSend(pull, draft, gone)).toMatchObject({ body: "Well done\n\n`tides.ts`: Split it", comments: [] });
});

it("keeps a comment on a place only while the picture is the same one", () => {
  const { of } = lines;
  const place = { side: "new", x: 12, y: 34, width: 900, height: 600 } as const;
  const onPlace: Pending = {
    _tag: "Place",
    of,
    path: "map.png",
    place,
    key: "three",
    comment: "A ferry?",
    commit: "old",
    from: null,
    picture: "b10b",
  };
  const now = (blob?: string): PullFile => ({
    ...file("@@ -1 +1 @@\n-a\n+b"),
    path: "map.png",
    ...(blob === undefined ? {} : { blob }),
  });
  const sent = (one: Pending, there: PullFile) =>
    toSend(
      pull,
      draft,
      placedIn([one], "new", new Map([[there.path, loadedFrom(there, { text: patchOf(there), isTooLong: false })]]), [
        there,
      ]),
    );
  const inText = { body: "Well done\n\n`map.png` at 12, 34: A ferry?", comments: [] };
  const { picture: _picture, ...unknown } = onPlace;

  expect(sent(onPlace, now("b10b")).comments).toMatchObject([{ body: "A ferry?", code: { commit: "new", place } }]);
  expect(sent(onPlace, now("an0ther"))).toMatchObject(inText);
  expect(sent(unknown, now())).toMatchObject(inText);
});
