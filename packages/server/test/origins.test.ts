// @module-tag database
import type { Origin } from "@loft/plugin-memory/Memory";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { References } from "../src/references/References.ts";
import { Threads } from "../src/threads/Threads.ts";
import { say } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call } from "./support/plain.ts";
import {
  apply,
  created,
  fact,
  forgetAll,
  GLOBAL,
  named,
  place,
  positionOf,
  saveFor,
  seen,
  textOf,
  useHidden,
  written,
  WITH_MEMORY,
  remembering,
} from "./support/kits/memoryKit.ts";

/** Saves with a reason, and answers with what was kept of that. */
const reasonFor = Effect.fnUntraced(function* (at: Thread.Thread, name: string, origin: string) {
  yield* saveFor(at, name, origin);
  const [kept] = (yield* named(name)).origins;
  return kept ?? (yield* Effect.die(new Error("It has no reason")));
});
const placeOf = (origin: Origin) => origin.reference ?? Effect.runSync(Effect.die(new Error("It has no place")));

const MARKDOWN = "Please:\n\n- **never** use `npm` here,\n  only [pnpm](https://pnpm.io) &amp; its lock\n- 👍 дякую";

/** After each test, whatever became of it. */
const tidied = Effect.ensuring(Effect.orDie(forgetAll));

const wordsIn = ({ origins }: { readonly origins: ReadonlyArray<Origin> }) =>
  origins.map(({ text, reference }) => reference?.words ?? text);

layer(LoftTest({ plugins: WITH_MEMORY }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect.each([
    ["as it was written", "use the second one", "use the second one"],
    [
      "in other quotation marks and capitals",
      "User: “Use the «second» database, It's empty”",
      'use the "second" database, it’s empty',
    ],
    ["over the end of a line", "The person: 'first line second line'", "first line\nsecond line"],
    ["with a stop that nobody wrote", "“do it on Friday.”", "do it on Friday"],
    ["in Cyrillic, behind emoji", "Користувач: «роби це в п'ятницю»", "роби це в п’ятницю"],
    [
      "in the middle of an explanation",
      "The build broke twice, so “use the second one” holds for tests",
      "use the second one",
    ],
  ] as const)("finds words of the person that an agent quotes %s", ([_what, origin, words]) =>
    Effect.gen(function* () {
      const at = yield* place;
      yield* say(at.id, `👩‍💻🇺🇦 ok, ${words}, and thanks`);
      const saved = yield* reasonFor(at, "it", origin);
      const kept = saved;
      const there = yield* written(placeOf(saved));
      expect(there).toBe(words);
      expect(kept).toMatchObject({ text: origin, isQuoted: true, reference: { words, who: "person", path: "/text" } });
    }).pipe(tidied),
  );

  it.effect("finds what a person wrote in Markdown, quoted without its signs or with them", () =>
    Effect.gen(function* () {
      const at = yield* place;
      yield* say(at.id, MARKDOWN);
      const plain = yield* reasonFor(at, "plain", "“never use npm here, only pnpm & its lock”");
      const signs = yield* reasonFor(at, "signs", "“**never** use `npm` here”");
      const outcome = { plain, signs, there: [yield* written(placeOf(plain)), yield* written(placeOf(signs))] };
      expect(outcome.there).toEqual([
        "never** use `npm` here,\n  only [pnpm](https://pnpm.io) &amp; its lock",
        "**never** use `npm` here",
      ]);
      // They are kept as people read them.
      expect(outcome.plain.reference?.words).toBe("never use npm here,\nonly pnpm & its lock");
      expect(outcome.signs.reference?.words).toBe("never use npm here");
    }).pipe(tidied),
  );

  it.effect("takes the latest message of the person, and before what anybody else said", () =>
    Effect.gen(function* () {
      const at = yield* place;
      yield* say(at.id, "use the second one");
      yield* say(at.id, "I repeat: use the second one, use the second one");
      const last = yield* positionOf(at.id, "I repeat: use the second one, use the second one");
      // The demo model answers with what it was told, and a command with what it prints.
      yield* say(at.id, call("bash", { command: "echo the port is 5433", at: "workspace" }));
      const person = placeOf(yield* reasonFor(at, "person", "“use the second one”"));
      const output = placeOf(yield* reasonFor(at, "output", "It printed “the port is 5433”"));
      const outcome = { last, person, output };
      expect(outcome.person).toMatchObject({ position: outcome.last, start: 10, end: 28, who: "person" });
      // It is in the command that the person gave.
      expect(outcome.output).toMatchObject({ who: "person", words: "the port is 5433" });
    }).pipe(tidied),
  );

  it.effect("finds what a call answered where the person did not say it", () =>
    Effect.gen(function* () {
      const at = yield* place;
      yield* say(at.id, call("bash", { command: "echo the port is $((5000 + 433))", at: "workspace" }));
      const kept = yield* reasonFor(at, "output", "It printed “the port is 5433”");
      expect(kept).toMatchObject({
        isQuoted: true,
        reference: { who: "tool", path: "/text", words: "the port is 5433" },
      });
    }).pipe(tidied),
  );

  it.effect("says that words are the agent's own when nobody said them, with the message that it was answering", () =>
    Effect.gen(function* () {
      const at = yield* place;
      yield* say(at.id, "should we use pnpm or npm?");
      const invented = yield* reasonFor(at, "invented", "User: “always use yarn”");
      // One word of a question is no decision about it.
      const word = yield* reasonFor(
        at,
        "word",
        "Decision after the comparison of both package managers: “pnpm” is faster",
      );
      const messages = (yield* (yield* Threads).itemsAfter(at.id, 0)).filter(({ content }) => content._tag === "User");
      const outcome = { invented, word, asked: messages.at(-2)?.position };
      expect(outcome.invented).toMatchObject({
        text: "User: “always use yarn”",
        isQuoted: false,
        reference: { position: outcome.asked, who: "person" },
      });
      expect(outcome.word.isQuoted).toBe(false);
    }).pipe(tidied),
  );

  it.effect("keeps no secret of a message, but its place", () =>
    Effect.gen(function* () {
      const token = `ghp_${"a1B2".repeat(9)}`;
      const at = yield* place;
      const text = `Here is ${token}`;
      yield* say(at.id, text);
      const own = yield* (yield* References).find({
        threadId: at.id,
        place: { _tag: "Text", position: yield* positionOf(at.id, text) },
      });
      yield* apply("m", created("person", GLOBAL, { origin: { text: "Why", from: own } }));
      const kept = (yield* named("person")).origins[0];
      expect(kept?.reference).toMatchObject({ words: "", path: "/text" });
      expect(JSON.stringify(kept)).not.toContain(token);
    }).pipe(tidied),
  );

  it.effect("keeps all reasons through changes and merges, takes away what a person drops, and brings it back", () =>
    Effect.gen(function* () {
      const at = yield* place;
      yield* say(at.id, "use the second one");
      yield* say(at.id, "and only on Fridays");
      yield* saveFor(at, "one", "“use the second one”");
      yield* useHidden(at, "memory_save", { ...(yield* seen("one")), body: "New.", origin: "“only on Fridays”" });
      yield* saveFor(at, "two", "“use the second one”");
      yield* textOf(at, "memory_apply", {
        message: "Together",
        changes: [{ op: "merge", memories: [yield* seen("one"), yield* seen("two")], ...fact("both") }],
      });
      const merged = yield* named("both");
      const { undo, history, batch } = yield* remembering;
      const dropped = yield* apply("Drop", {
        _tag: "Update",
        id: merged.id,
        version: merged.version,
        dropped: [0],
        origin: { text: "I say so" },
      });
      const after = yield* named("both");
      yield* undo(dropped.id);
      const [, , last] = yield* history;
      const outcome = {
        merged,
        after,
        undone: yield* named("both"),
        step: last && (yield* batch(last.id)).steps[0]?.after,
      };
      expect(wordsIn(outcome.merged)).toEqual(["use the second one", "only on Fridays"]);
      expect(wordsIn(outcome.after)).toEqual(["only on Fridays", "I say so"]);
      expect(outcome.undone.origins).toEqual(outcome.merged.origins);
      // The history has the places too.
      expect(outcome.step?.origins).toEqual(outcome.merged.origins);
    }).pipe(tidied),
  );
});
