// @module-tag database
import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { PluginId, PluginItemKind } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import type { PluginItem } from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import type { SimpleStore } from "@loft/engine/testing/simpleTranscript";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Threads as ThreadsOfPlugins } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Search } from "../src/search/Search.ts";
import { Waker } from "../src/events/Waker.ts";
import { Threads } from "../src/threads/Threads.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { NOTE, notesPlugin } from "./support/kits/pluginsForTests.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { askedFor, quiet, say, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, stopServer } from "./support/loft/loftTest.ts";
import { call, resultOf, texts } from "./support/plain.ts";

/** The way of plugins into threads. */
const door = lettingOut([], ThreadsOfPlugins);
/** What an engine for the tests has written down, for them to lose. */
const records: SimpleStore = new Map();
const simplePlugin = ServerPlugin.make({
  id: "simple",
  name: "Simple",
  description: "",
  layer: Engines.addMade(Effect.succeed(makeSimpleEngine({ id: "simple", store: records }))),
});
const INSTALLED = [notesPlugin, door.plugin, simplePlugin, kettlePlugin];

const asked = Effect.fnUntraced(function* (id: ThreadId) {
  const { open } = yield* Requests;
  const all = yield* open.pipe(
    waitUntil(`a question of thread ${id}`, (some) => some.some((one) => one.threadId === id)),
  );
  return yield* Effect.fromNullishOr(all.find((one) => one.threadId === id));
});
/** What the agent says last, once it has nothing more to do. */
const answered = (id: ThreadId) =>
  Effect.gen(function* () {
    const threads = yield* Threads;
    const last = (yield* threads.itemsAfter(id, 0)).at(-1)?.content;
    const { state } = yield* threads.get(id);
    return state === "idle" && last?._tag === "Assistant" && last.toolCalls.length === 0 ? last.text : undefined;
  }).pipe(waitUntil(`an answer in thread ${id}`, (text) => text !== undefined));
/** Waits until what came has woken the agent, and it has answered. */
const woken = Effect.fnUntraced(function* (id: ThreadId) {
  yield* (yield* Threads)
    .itemsAfter(id, 0)
    .pipe(waitUntil(`thread ${id} to be woken`, (items) => items.some(({ content }) => content._tag === "Wake")));
  yield* answered(id);
});
const NOTES = PluginId.make("notes");
const add = (
  id: ThreadId,
  key: string,
  item: PluginItem,
  { wakes = false, remember = Effect.void }: { wakes?: boolean; remember?: Effect.Effect<void> } = {},
) => Effect.flatMap(door.services, (threads) => threads.add(id, [{ key, item }], { wakes, remember }));
const note = (id: ThreadId, text: string, options?: Parameters<typeof add>[3]) =>
  add(id, text, NOTE.make({ text }), options);
const kinds = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* (yield* Threads).itemsAfter(id, 0)).map(({ content }) =>
    content._tag === "Plugin" ? content.text : content._tag,
  );
});
/** All that the agent was ever given, as its messages. */
const known = Effect.fnUntraced(function* (id: ThreadId) {
  yield* say(id, "?");
  // What Loft itself notes comes before the answer.
  return yield* answered(id);
});
const timesIn = (text: string, part: string) => text.split(part).length - 1;

// How one reads is in `itemsOfPlugins.test.ts`. Here is where they are kept, whom they wake, and who gets them.
layer(LoftThatStops({ plugins: INSTALLED }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("puts an item where the thread is, wakes nobody, and is read with the next message, once", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* note(id, "one");
        yield* note(id, "one");
        // Whatever is to wake it does so now.
        yield* (yield* Waker).wakeNow(id);
        const before = {
          kinds: yield* kinds(id).pipe(stays(({ length }) => length === 3)),
          state: (yield* (yield* Threads).get(id)).state,
        };
        const answer = texts(yield* say(id, "hello")).at(-1);
        const seen = { before, answer, all: yield* known(id), kinds: yield* kinds(id) };
        expect(seen.before).toEqual({ kinds: ["User", "Assistant", "A note: one"], state: "idle" });
        expect(seen.answer).toContain("You said: **hello**");
        expect(seen.answer).toContain("Meanwhile: Item of notes/note");
        expect(timesIn(seen.all, '"data":{"text":"one"}')).toBe(1);
        expect(timesIn(seen.all, "</events>")).toBe(1);
        expect(seen.kinds).toEqual(["User", "Assistant", "A note: one", "User", "Assistant", "User", "Assistant"]);
      }),
    ),
  );

  it.effect("wakes the agent with several at once, and not again for what it has read", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* note(id, "two", { wakes: true });
        yield* note(id, "three", { wakes: true });
        yield* woken(id);
        const first = yield* kinds(id);
        // A person is faster than what wakes it.
        yield* note(id, "four", { wakes: true });
        yield* say(id, "hi");
        const after = yield* kinds(id);
        yield* (yield* Waker).wakeNow(id);
        const later = yield* kinds(id).pipe(stays(({ length }) => length === after.length));
        const seen = { woken: first, after, later };
        expect(seen.woken).toEqual(["User", "Assistant", "A note: two", "A note: three", "Wake", "Assistant"]);
        expect(seen.later).toEqual(seen.after);
      }),
    ),
  );

  it.effect("keeps the item and what the plugin remembers, or neither", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        const sql = yield* SqlClient.SqlClient;
        const remember = (text: string) =>
          Effect.asVoid(Effect.orDie(sql`INSERT INTO plugin_notes.notes (text) VALUES (${text})`));
        yield* note(id, "kept", { remember: remember("kept") });
        yield* Effect.exit(
          note(id, "lost", { remember: Effect.andThen(remember("lost"), Effect.die(new Error("no luck"))) }),
        );
        // Its thread is not there.
        yield* add(ThreadId.make("00000000-0000-0000-0000-000000000000"), "gone", NOTE.make({ text: "gone" }), {
          remember: remember("gone"),
        });
        const notes = yield* sql<{
          text: string;
        }>`SELECT text FROM plugin_notes.notes WHERE text IN ('kept', 'lost', 'gone')`;
        const seen = { kinds: yield* kinds(id), notes: notes.map(({ text }) => text) };
        expect(seen).toEqual({ kinds: ["User", "Assistant", "A note: kept"], notes: ["kept"] });
      }),
    ),
  );

  it.effect("stands for itself in plain words where its plugin does not run, for models, readers and the search", () =>
    onServer(
      Effect.gen(function* () {
        const plugins = yield* Plugins;
        const { id } = yield* thread();
        yield* note(id, "zanzibar");
        yield* plugins.turn(NOTES, false);
        const all = yield* known(id);
        const reader = yield* thread();
        const read = resultOf(yield* say(reader.id, call("read_thread", { thread: `loft:thread/${id}`, position: 3 })));
        yield* plugins.turn(NOTES, true);
        const found = yield* (yield* Search).find({ words: "zanzi", who: "plugin" });
        const inThread = yield* (yield* Search).inThread(id, "note: zanzibar");
        const seen = {
          all,
          read: read?.text ?? "",
          found: found.threads.map(({ threadId }) => threadId === id),
          inThread,
        };
        expect(seen.all).toContain('"text":"A note: zanzibar"');
        expect(seen.read).toContain('"text":"A note: zanzibar"');
        expect(seen.found).toEqual([true]);
        expect(seen.inThread[0]).toEqual({ place: { _tag: "Text", position: 3 }, count: 1 });
      }),
    ),
  );

  it.effect("is told to a fork that shows it, though it came after the last thing the agent said", () =>
    onServer(
      Effect.gen(function* () {
        const threads = yield* Threads;
        const { id } = yield* thread();
        yield* note(id, "seven");
        const forked = yield* threads.fork(id, 3);
        const seen = { kinds: yield* kinds(forked.id), all: yield* known(forked.id) };
        expect(seen.kinds).toEqual(["User", "Assistant", "A note: seven"]);
        expect(timesIn(seen.all, '"data":{"text":"seven"}')).toBe(1);
        // It took up the conversation, and did not get a record of it.
        expect(seen.all).not.toContain("<record>");
      }),
    ),
  );

  it.effect("goes on after a restart that came before the agent was woken", () =>
    Effect.gen(function* () {
      const id = yield* onServer(
        Effect.gen(function* () {
          const created = yield* thread();
          yield* note(created.id, "eight", { wakes: true });
          return created.id;
        }),
      );
      yield* restart({ plugins: INSTALLED });
      const all = yield* onServer(
        Effect.gen(function* () {
          yield* woken(id);
          return { kinds: yield* kinds(id), all: yield* known(id) };
        }),
      );
      expect(all.kinds).toEqual(["User", "Assistant", "A note: eight", "Wake", "Assistant"]);
      expect(timesIn(all.all, '"data":{"text":"eight"}')).toBe(1);
    }),
  );

  it.effect("is told again to an engine that has lost the message it was told with", () =>
    Effect.gen(function* () {
      const { id, early } = yield* onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          const { id: created } = yield* threads.start({
            place: { parentId: null, environmentIds: [] },
            engine: EngineId.make("simple"),
            model: ModelId.make("simple/echo"),
            effort: null,
            message: { text: "hello", attachmentIds: [] },
          });
          // Before the agent has any session.
          yield* note(created, "nine");
          yield* (yield* AgentRunner).wake(created);
          const first = yield* answered(created);
          yield* quiet(created, 0);
          yield* note(created, "ten");
          yield* askedFor(created, BOIL);
          return { id: created, early: first };
        }),
      );
      expect(early).toContain('"data":{"text":"nine"}');
      yield* stopServer;
      for (const [native, entries] of records) {
        records.set(
          native,
          entries.slice(
            0,
            entries.findIndex(({ text }) => text.includes("Tea")),
          ),
        );
      }
      yield* restart({ plugins: INSTALLED });
      const all = yield* onServer(
        Effect.gen(function* () {
          const { answer } = yield* Requests;
          yield* answer((yield* asked(id)).id, { _tag: "Approved" });
          yield* answered(id);
          return yield* known(id);
        }),
      );
      expect(all).toContain("<restart>");
      expect(timesIn(all, '"data":{"text":"ten"}')).toBe(1);
    }),
  );

  it.effect("is in the record that another engine begins with, and in the one after an engine's data was deleted", () =>
    onServer(
      Effect.gen(function* () {
        const threads = yield* Threads;
        const plugins = yield* Plugins;
        const simple = PluginId.make("simple");
        const { id } = yield* thread();
        yield* note(id, "eleven");
        yield* threads.update(id, { engine: EngineId.make("simple"), model: ModelId.make("simple/echo") });
        const other = yield* known(id);
        yield* plugins.turn(simple, false);
        const before = yield* plugins.data(simple);
        yield* plugins.erase(simple);
        const after = yield* plugins.data(simple);
        yield* plugins.turn(simple, true);
        yield* note(id, "twelve");
        const again = yield* known(id);
        const handovers = (yield* threads.itemsAfter(id, 0)).flatMap(({ content }) =>
          content._tag === "Handover" ? [content.because] : [],
        );
        const seen = { other, again, handovers, agents: [before.agents, after.agents] };
        for (const text of [seen.other, seen.again]) {
          expect(text).toContain("<record>");
          expect(text).toContain('"data":{"text":"eleven"}');
        }
        expect(seen.again).toContain('"data":{"text":"twelve"}');
        expect(seen.handovers).toEqual(["engine", "lost"]);
        expect(seen.agents[0]).toBeGreaterThan(0);
        expect(seen.agents[1]).toBe(0);
      }),
    ),
  );

  it.effect("deletes what a plugin has kept once it is off, and leaves plain texts", () =>
    onServer(
      Effect.gen(function* () {
        const time = yield* now;
        const plugins = yield* Plugins;
        const sql = yield* SqlClient.SqlClient;
        const { id } = yield* thread();
        const long = "x".repeat(5000);
        yield* note(id, long);
        yield* sql`INSERT INTO views (tab, key, value, changed_at) VALUES ('', 'notes/wide', 'true', ${time}), ('', 'other', 'true', ${time})`;
        const whileOn = yield* Effect.flip(plugins.erase(NOTES));
        yield* plugins.turn(NOTES, false);
        const before = yield* plugins.data(NOTES);
        yield* plugins.erase(NOTES);
        const after = yield* plugins.data(NOTES);
        const items = (yield* (yield* Threads).itemsAfter(id, 0)).flatMap(({ content }) =>
          content._tag === "Plugin" ? [content] : [],
        );
        const views = yield* sql<{ key: string }>`SELECT key FROM views WHERE key IN ('notes/wide', 'other')`;
        // On again, it begins anew.
        yield* plugins.turn(NOTES, true);
        const list = resultOf(yield* say(id, call("notes__list", {})))?.text;
        const missing = yield* Effect.flip(plugins.erase(PluginId.make("other")));
        const seen = { whileOn: whileOn._tag, before, after, items, long, views, list, missing: missing._tag };
        expect(seen.whileOn).toBe("Rejected");
        expect(seen.before).toMatchObject({ tables: 1, choices: 1 });
        expect(seen.before.items).toBeGreaterThan(1);
        expect(seen.before.threads).toBeGreaterThan(1);
        expect(seen.after).toEqual({
          tables: 0,
          size: 0,
          items: 0,
          threads: 0,
          environments: [],
          agents: 0,
          choices: 0,
        });
        expect(seen.items).toEqual([
          {
            _tag: "Plugin",
            kind: PluginItemKind.make("notes/note"),
            version: 2,
            data: null,
            text: `A note: ${seen.long}`,
          },
        ]);
        expect(seen.views).toEqual([{ key: "other" }]);
        expect(seen.list).toBe("none");
        expect(seen.missing).toBe("NotFound");
      }),
    ),
  );
});
