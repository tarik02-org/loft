// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { BranchId } from "@loft/domain/Thread";
import { fragmentId } from "@loft/domain/Reference";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { References } from "../src/references/References.ts";
import { Threads } from "../src/threads/Threads.ts";
import { chooseVersion, editMessage } from "../src/actions/turning.ts";
import { Projects } from "../src/projects/Projects.ts";
import { say, settled, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { lastPosition } from "./support/threads.ts";
import {
  apply,
  forgetAll,
  GLOBAL,
  named,
  place,
  positionOf,
  saveFor,
  seen,
  textOf,
  use,
  written,
  WITH_MEMORY,
  remembering,
} from "./support/kits/memoryKit.ts";

const recall = (at: Thread.Thread) => textOf(at, "memory_get", { names: ["wide", "own"] });

/** After each test, whatever became of it. */
const tidied = Effect.ensuring(Effect.orDie(forgetAll));

layer(LoftTest({ plugins: WITH_MEMORY }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells an agent the place only in a thread that it may read, and nothing of any other", () =>
    Effect.gen(function* () {
      const inside = yield* place;
      const { parentId } = yield* (yield* Projects).get(inside.projectId);
      const reader = yield* thread([], parentId);
      const stranger = yield* place;
      yield* say(inside.id, "never deploy on Fridays, says the client Acme");
      yield* saveFor(inside, "wide", "“never deploy on Fridays”");
      yield* saveFor(inside, "own", "It broke");
      // The person lets it be known everywhere.
      yield* apply(
        "Everywhere",
        { _tag: "Update", ...(yield* seen("wide")), scope: GLOBAL },
        { _tag: "Update", ...(yield* seen("own")), scope: GLOBAL },
      );
      const { reference } = (yield* named("wide")).origins[0] ?? {};
      const link = `loft:message/${reference ? fragmentId(reference) : ""}`;
      const answers = {
        beside: yield* recall(reader),
        around: yield* textOf(reader, "read_thread", {
          thread: `loft:thread/${inside.id}`,
          position: reference?.position ?? 0,
        }),
        mention: yield* textOf(reader, "read_mention", { link }),
        outside: yield* recall(stranger),
        refused: yield* use(stranger, "read_mention", { link }),
        sent: yield* Effect.flip(
          (yield* Threads).enqueue(stranger.id, { source: "user", text: `See [@never deploy](${link})` }),
        ),
      };
      yield* (yield* Projects).remove([inside.projectId]);
      const { beside, around, mention, outside, refused, sent, id, gone, position } = {
        ...answers,
        id: inside.id,
        gone: yield* recall(reader),
        position: reference?.position,
      };

      expect(beside).toContain(`From position ${position} of loft:thread/${id}, by the person`);
      expect(beside).toContain(`An agent's own words, as it answered position`);
      expect(around).toContain("never deploy on Fridays, says the client Acme");
      expect(mention).toContain("> never deploy on Fridays\n");
      expect(mention).toContain("says the client Acme");
      for (const text of [outside, gone]) {
        expect(text).toMatch(/^- “never deploy on Fridays”$/m);
        expect(text).toContain("- It broke");
        expect(text).not.toMatch(/position|loft:thread|Acme|own words/);
      }
      expect(refused.isError).toBe(true);
      expect(refused.text).not.toMatch(/Acme|Fridays/);
      expect(sent).toMatchObject({ _tag: "Rejected", reason: { _tag: "OutsideZone" } });
    }).pipe(tidied),
  );

  it.effect("knows a message in the version that shows it, and marks it in forks too", () =>
    Effect.gen(function* () {
      const at = yield* place;
      yield* say(at.id, "use the second one");
      const position = yield* positionOf(at.id, "use the second one");
      yield* saveFor(at, "it", "“use the second one”");
      const { reference } = (yield* named("it")).origins[0] ?? {};
      const { read } = yield* References;
      const { ofThread } = yield* remembering;
      const fragment = reference ?? (yield* Effect.die(new Error("no place")));
      const before = yield* read(fragment);
      const fork = yield* (yield* Threads).fork(at.id);
      const last = yield* lastPosition(at.id);
      yield* editMessage(at.id, { position, message: { text: "use the first one", attachmentIds: [] } });
      yield* settled(at.id, last);
      const other = yield* read(fragment);
      const marked = { edited: yield* ofThread(at.id), fork: yield* ofThread(fork.id) };
      const unrelated = yield* ofThread((yield* place).id);
      const around = yield* textOf(at, "read_thread", { position, around: 0 });
      yield* chooseVersion(at.id, other.branchId ?? BranchId.make(""));
      const again = yield* read(fragment);

      expect(before).toMatchObject({ branchId: null, nth: 0, isWhole: true, place: { _tag: "Text", position } });
      expect(other.branchId).not.toBeNull();
      expect(other.reference).toEqual(before.reference);
      expect(around).toContain("use the second one");
      expect(again.branchId).toBeNull();
      const mark = { name: "it", position };
      expect(marked).toMatchObject({ edited: [mark], fork: [mark] });
      expect(unrelated).toEqual([]);
    }).pipe(tidied),
  );

  it.effect("keeps the words when the thread is gone", () =>
    Effect.gen(function* () {
      const at = yield* place;
      yield* say(at.id, "use the second one");
      yield* saveFor(at, "it", "“use the second one”", { scope: "zone" });
      const { reference } = (yield* named("it")).origins[0] ?? {};
      yield* (yield* Projects).remove([at.projectId]);
      const missing = yield* Effect.flip(
        (yield* References).read(reference ?? (yield* Effect.die(new Error("no place")))),
      );
      const { origins, id, version } = yield* named("it");
      // It can still be changed, and what a person selected there before it went is only a text.
      yield* apply("m", {
        _tag: "Update",
        id,
        version,
        body: "New",
        ...(reference && { origin: { text: "x y", from: reference } }),
      });
      const outcome = { missing, origins, changed: (yield* named("it")).origins };
      expect(outcome.missing).toMatchObject({ _tag: "NotFound" });
      expect(outcome.origins[0]?.reference).toMatchObject({ words: "use the second one", who: "person" });
      expect(outcome.changed).toEqual([...outcome.origins, { text: "x y", reference: null, isQuoted: false }]);
    }).pipe(tidied),
  );

  it.effect(
    "finds what a person selected: which one of several, over lines, in what a call answered, and in long texts",
    () =>
      Effect.gen(function* () {
        // The demo model takes its time over long messages, but not over what a call answers.
        const command = "for i in $(seq 900); do printf 'слово 👍 '; done; printf 'the end is here'";
        const long = `${"слово 👍 ".repeat(900)}the end is here`;
        const at = yield* place;
        const { find, read } = yield* References;
        const text = "**one** two\n\none two, one\ntwo";
        yield* say(at.id, text);
        const items = yield* say(at.id, call("bash", { command: "printf 'a b\\na b'", at: "workspace" }));
        const result = resultOf(items);
        const position = items.find(({ content }) => content === result)?.position ?? 0;
        const longItems = yield* say(at.id, call("bash", { command, at: "workspace" }));
        const longResult = resultOf(longItems);
        const inText = { threadId: at.id, place: { _tag: "Text" as const, position: yield* positionOf(at.id, text) } };
        const third = yield* find({ ...inText, words: "one two", nth: 2 });
        const all = yield* find({ ...inText });
        const outcome = {
          third: { ...(yield* read(third)), there: yield* written(third) },
          all: yield* read(all),
          absent: yield* Effect.flip(find({ ...inText, words: "one two", nth: 7 })),
          output: yield* find({
            threadId: at.id,
            place: { _tag: "Call", position, callId: result?.callId ?? CallId.make("") },
            words: "a b",
            nth: 1,
          }),
          end: yield* find({
            threadId: at.id,
            place: {
              _tag: "Call",
              position: longItems.find(({ content }) => content === longResult)?.position ?? 0,
              callId: longResult?.callId ?? CallId.make(""),
            },
            words: "the end is",
          }),
        };
        expect(outcome.third).toMatchObject({ there: "one\ntwo", nth: 2, isWhole: false });
        expect(outcome.all).toMatchObject({
          isWhole: true,
          reference: { start: 0, end: 29, words: "one two\none two, one\ntwo" },
        });
        expect(outcome.absent).toMatchObject({ _tag: "NotFound" });
        expect(outcome.output).toMatchObject({ start: 4, end: 7, path: "/text", who: "tool" });
        // Counted in UTF-16 units of the whole text, though the item's head has only its beginning.
        expect(outcome.end).toMatchObject({
          start: long.indexOf("the end"),
          end: long.indexOf(" here"),
          words: "the end is",
        });
      }).pipe(tidied),
  );

  it.effect("tells an agent that there is no such thread, by what is no ID too", () =>
    Effect.gen(function* () {
      const at = yield* place;
      const said = yield* Effect.forEach(["harbour", at.id.toUpperCase()], (name) =>
        Effect.all([
          use(at, "read_thread", { thread: `loft:thread/${name}`, position: 1 }),
          use(at, "tell_thread", { thread: name, message: "Look", wait: false }),
        ]),
      );
      for (const { text, isError } of said.flat()) {
        expect(isError).toBe(true);
        expect(text).toContain("There is no such thread");
      }
    }).pipe(tidied),
  );

  it.effect("reads a whole message by loft:message/<thread>/<position> and sub-paths, within its zone only", () =>
    Effect.gen(function* () {
      const inside = yield* place;
      const { parentId } = yield* (yield* Projects).get(inside.projectId);
      const reader = yield* thread([], parentId);
      const stranger = yield* place;
      yield* say(inside.id, "never deploy on Fridays, says the client Acme");
      const position = yield* positionOf(inside.id, "never deploy on Fridays, says the client Acme");
      const byPosition = `loft:message/${inside.id}/${position}`;
      const bySubpath = `${byPosition}/text`;
      const wrapped = `[@quote](${byPosition})`;
      const answers = {
        plain: yield* textOf(reader, "read_mention", { link: byPosition }),
        subpath: yield* textOf(reader, "read_mention", { link: bySubpath }),
        wrapped: yield* textOf(reader, "read_mention", { link: wrapped }),
        refused: yield* use(stranger, "read_mention", { link: byPosition }),
      };

      for (const text of [answers.plain, answers.subpath, answers.wrapped]) {
        expect(text).toContain("never deploy on Fridays, says the client Acme");
        expect(text).toContain(`At position ${position}`);
      }
      expect(answers.refused.isError).toBe(true);
      expect(answers.refused.text).not.toContain("Acme");
    }).pipe(tidied),
  );
});
