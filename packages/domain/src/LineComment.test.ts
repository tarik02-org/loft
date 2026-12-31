import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { linesLabel, NewLineComment } from "./LineComment.ts";
import { SendMessage } from "./Thread.ts";

const isMessage = Schema.is(SendMessage);
const isComment = Schema.is(NewLineComment);

const at = (side: "old" | "new", number: number) => ({ side, number });

it("names lines by their numbers, and says of old ones that they are", () => {
  expect(linesLabel({ first: at("new", 12), last: at("new", 18) })).toBe("12–18");
  expect(linesLabel({ first: at("new", 12), last: at("new", 12) })).toBe("12");
  expect(linesLabel({ first: at("old", 12), last: at("old", 18) })).toBe("12–18 (old)");
  expect(linesLabel({ first: at("old", 7), last: at("new", 7) })).toBe("7 (old)–7");
});

const comment = {
  of: { _tag: "Repository", id: "r", since: "commit" },
  path: "src/a.ts",
  first: at("new", 1),
  last: at("new", 1),
  lines: [{ old: null, new: 1, text: "a" }],
  count: 1,
  above: [],
  below: [],
  comment: "why?",
};

it("lets a message be of comments alone, and refuses what is too long", () => {
  expect(isMessage({ text: "", attachmentIds: [], lineComments: [comment] })).toBe(true);
  expect(isMessage({ text: "", attachmentIds: [], lineComments: [] })).toBe(false);
  expect(isComment({ ...comment, comment: "x".repeat(4001) })).toBe(false);
  expect(isComment({ ...comment, lines: [{ old: null, new: 1, text: "x".repeat(20_001) }] })).toBe(false);
});
