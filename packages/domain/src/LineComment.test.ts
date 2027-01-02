import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { CodeLine, commentedLabel, commentedWith, DiffLine, linesLabel, NewLineComment } from "./LineComment.ts";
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

const written = {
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
const comment = { _tag: "Lines", ...written };

it("lets a message be of comments alone, and refuses what is too long", () => {
  expect(isMessage({ text: "", attachmentIds: [], lineComments: [comment] })).toBe(true);
  expect(isMessage({ text: "", attachmentIds: [], lineComments: [] })).toBe(false);
  expect(isComment({ ...comment, comment: "x".repeat(4001) })).toBe(false);
  expect(isComment({ ...comment, lines: [{ old: null, new: 1, text: "x".repeat(20_001) }] })).toBe(false);
});

/** As who knows only lines has it. */
const onlyLines = Schema.Struct({
  first: CodeLine,
  last: CodeLine,
  lines: Schema.Array(DiffLine),
  count: Schema.Int,
  above: Schema.Array(DiffLine),
  below: Schema.Array(DiffLine),
});
const readLines = Schema.decodeUnknownSync(onlyLines);
const writeLines = Schema.encodeUnknownSync(onlyLines);
const draft = commentedWith({ comment: Schema.String });
const readDraft = Schema.decodeUnknownSync(draft);
const writeDraft = Schema.encodeUnknownSync(draft);

it("reads what was written before files could be commented on, and writes it as it was", () => {
  const read = readDraft(written);
  expect(read).toMatchObject({ _tag: "Lines", count: 1 });
  expect(writeDraft(read)).toEqual(written);
  // The lines are left out where there is a secret in them.
  expect(readDraft({ ...written, lines: [] })._tag).toBe("Lines");
});

it("writes a comment on a file so that who knows only lines reads it, and passes it on", () => {
  const { of, path } = readDraft(written);
  const onFile = { _tag: "File", of, path, comment: "why?" } as const;
  const sent = writeDraft(onFile);
  expect(readDraft(sent)).toEqual(onFile);
  const passedOn = writeLines(readLines(sent));
  expect(readDraft({ ...passedOn, of: written.of, path, comment: "why?" })).toEqual(onFile);
  expect(commentedLabel(onFile)).toBe("src/a.ts");
});

it("writes a comment on a place in a picture so that who knows only files has it on the file", () => {
  const { of } = readDraft(written);
  const place = { side: "old", x: 120, y: 340, width: 900, height: 600 } as const;
  const inPicture = { _tag: "Place", of, path: "map.png", place, comment: "why?" } as const;
  const { place: _place, ...older } = Object(writeDraft(inPicture));

  expect(readDraft(writeDraft(inPicture))).toEqual(inPicture);
  expect(readDraft(older)).toEqual({ _tag: "File", of, path: "map.png", comment: "why?" });
  expect(commentedLabel(inPicture)).toBe("map.png at 120, 340 (old)");
  expect(isComment({ ...inPicture, place: { ...place, x: 901 } })).toBe(false);
});
