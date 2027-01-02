import { RepositoryId } from "@loft/domain/Repository";
import type { DraftLineComment } from "@loft/plugin/client/lineComments";
import { expect, it } from "vite-plus/test";

import { makeComposers } from "@loft/client/message/composers";
import type { ComposerHandle } from "@loft/client/message/composers";

// Which message a comment on lines goes into, where several conversations are on the page and one is in sight.

const COMMENT: DraftLineComment = {
  key: "c",
  _tag: "Lines",
  of: { _tag: "Repository", id: RepositoryId.make("r"), since: "commit" },
  path: "seasons.ts",
  first: { side: "new", number: 3 },
  last: { side: "new", number: 3 },
  lines: [{ old: null, new: 3, text: "const a = 1;" }],
  count: 1,
  above: [],
  below: [],
  comment: "why?",
};

const nothing = () => undefined;

function makeFields() {
  const composers = makeComposers((then) => {
    const frame = requestAnimationFrame(then);
    return () => {
      cancelAnimationFrame(frame);
    };
  });
  const commented: Array<string> = [];
  const shown: Array<string> = [];
  const field = (name: string): ComposerHandle => ({
    focusForCitation: nothing,
    insertQuote: nothing,
    insertCitations: nothing,
    insertMention: nothing,
    attach: nothing,
    changeLineComments: () => {
      commented.push(name);
    },
    show: () => {
      shown.push(name);
    },
  });
  return {
    composers,
    field,
    commented,
    shown,
    say: (goes = false) => composers.lineCommentsWith(nothing).add([COMMENT], { goes }),
  };
}

it("has a comment go to the conversation that was in sight last, and not to one that came after it unseen", () => {
  const { composers, field, commented, say } = makeFields();
  const [tides, boats] = [field("tides"), field("boats")];
  composers.register(tides);
  composers.note(tides);
  composers.register(boats);
  say();
  composers.note(boats);
  say();
  expect(commented).toEqual(["tides", "boats"]);
});

it("has it go to the one before that once this is gone", () => {
  const { composers, field, commented, say } = makeFields();
  const [tides, boats] = [field("tides"), field("boats")];
  composers.register(tides);
  composers.note(tides);
  const leave = composers.register(boats);
  composers.note(boats);
  leave();
  say();
  expect(commented).toEqual(["tides"]);
});

it("leads to the message that comments are handed to, and not to the one that one goes on writing beside", () => {
  const { composers, field, shown, say } = makeFields();
  composers.register(field("tides"));
  say();
  expect(shown).toEqual([]);
  say(true);
  expect(shown).toEqual(["tides"]);
});

it("opens one message for all comments that are handed over where there is none", async () => {
  const { composers, field, commented, shown } = makeFields();
  let opened = 0;
  const comments = composers.lineCommentsWith(() => {
    opened += 1;
  });
  expect(comments.add([COMMENT], { goes: false })).toBe(false);
  expect(opened).toBe(0);
  comments.add([COMMENT, { ...COMMENT, key: "d" }], { goes: true });
  expect(opened).toBe(1);
  composers.register(field("new"));
  await expect.poll(() => commented).toEqual(["new"]);
  expect(shown).toEqual(["new"]);
});
