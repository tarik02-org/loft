// @module-tag database
import { now } from "@loft/database/time";
import type { FileSettings } from "@loft/domain/FileSettings";
import type * as Thread from "@loft/domain/Thread";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Waits } from "@loft/plugin/server/Waits";
import type { PluginWait } from "@loft/plugin/server/Waits";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { EngineSessions } from "../src/engines/EngineSessions.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Search } from "../src/search/Search.ts";
import { cleanOldThreads } from "../src/threads/cleanOldThreads.ts";
import { OldThreadStore } from "../src/threads/OldThreadStore.ts";
import { OldThreadStoreLive } from "../src/threads/OldThreadStoreLive.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Usages } from "../src/usage/Usages.ts";
import { askedFor, environment, say, thread, unasked, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call } from "./support/plain.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { itemsOf, projectIn } from "./support/threads.ts";

const automated: Array<PluginWait> = [];
const clockwork = ServerPlugin.make({
  id: "clockwork",
  name: "Clockwork",
  description: "",
  layer: Waits.add({
    of: (threads) =>
      Effect.sync(() => automated.filter(({ threadId }) => threads === undefined || threads.includes(threadId))),
  }),
});

const LONG = "a line of a long file\n".repeat(400);
const CLEANED = "Output cleaned up";

/** What the sweep of an hour does with old threads, by this setting. */
const sweep = Effect.fnUntraced(function* (cleanThreadsAfterDays: FileSettings["cleanThreadsAfterDays"]) {
  yield* saveSettings(cleanThreadsAfterDays === undefined ? {} : { files: { cleanThreadsAfterDays } });
  yield* Effect.provide(cleanOldThreads, OldThreadStoreLive);
  yield* (yield* EngineSessions).forgetGone;
  yield* saveSettings({});
});
/** As if nothing had happened there for so many days, and somebody had looked at it. */
const rested = Effect.fnUntraced(function* ({ id, projectId }: Pick<Thread.Thread, "id" | "projectId">, days: number) {
  const sql = yield* SqlClient.SqlClient;
  const then = sql`${yield* now} - ${days}::int * interval '1 day'`;
  // It was cleaned up before that, if it was.
  yield* sql`
    UPDATE threads SET unread = false, updated_at = ${then}, cleaned_at = cleaned_at - ${days}::int * interval '1 day'
    WHERE id = ${id}
  `;
  yield* sql`UPDATE projects SET touched_at = ${then} WHERE id = ${projectId}`;
});
const settle = Effect.fnUntraced(function* ({ projectId }: Pick<Thread.Thread, "projectId">) {
  yield* (yield* Projects).update(projectId, { settled: true });
});
/** The results in a thread, by the names of their tools. */
const resultsIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* itemsOf(id)).flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : []));
});
const printedIn = (id: Thread.ThreadId) => Effect.map(resultsIn(id), (all) => all.map(({ text }) => text));
const isCleaned = (id: Thread.ThreadId) => Effect.map(printedIn(id), (all) => all.includes(CLEANED));
/** One with a command that has printed this. */
const withCommand = Effect.fnUntraced(function* (words = "walnuts", isInside = false) {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const made = yield* thread([env], isInside ? (yield* projectIn(zoneId, { name: "Folder" })).id : null);
  yield* say(made.id, call("bash", { at: env.name, command: `echo ${words}` }));
  return { ...made, env };
});

layer(LoftTest({ plugins: [clockwork] }), { excludeTestServices: true, timeout: "2 minutes" })((it) => {
  it.effect("deletes what tools answered at length and the session, and keeps all that was said and done", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const fs = yield* FileSystem.FileSystem;
      const { id, projectId, env } = yield* withCommand();
      yield* fs.writeFileString(`${env.cwd}/long.txt`, LONG);
      yield* fs.writeFileString(`${env.cwd}/short.txt`, "a short file");
      yield* say(id, call("read", { at: env.name, path: `${env.cwd}/long.txt` }));
      yield* say(id, call("read", { at: env.name, path: `${env.cwd}/short.txt` }));
      yield* say(id, call("bash", { at: env.name, command: "echo hazelnuts; exit 3" }));
      yield* say(id, call("bash", { at: env.name, command: "true" }));
      const usages = yield* Usages;
      const natives = (yield* sql<{ native: string }>`
        SELECT native FROM engine_sessions WHERE thread_id = ${id} AND native IS NOT NULL
      `).map(({ native }) => native);
      const kept = Effect.gen(function* () {
        const [printed] = yield* sql<{ count: number }>`
          SELECT count(*)::int AS count FROM terminal_output o JOIN terminals t ON t.id = o.terminal_id
          WHERE t.thread_id = ${id}
        `;
        const sessions = yield* sql`SELECT 1 FROM plugin_pi.sessions WHERE id = ANY(${natives})`;
        return { hasPrinted: printed?.count !== 0, sessions: sessions.length };
      });
      const [before, cost, there] = [yield* itemsOf(id), yield* usages.thread(id), yield* kept];
      expect(there).toEqual({ hasPrinted: true, sessions: 1 });

      yield* rested({ id, projectId }, 31);
      yield* settle({ projectId });
      yield* sweep(30);
      const after = yield* itemsOf(id);
      const others = (all: typeof after) => all.filter(({ content }) => content._tag !== "ToolResult");
      expect(others(after)).toEqual(others(before));
      expect(yield* usages.thread(id)).toEqual(cost);
      expect(yield* resultsIn(id)).toMatchObject([
        { name: "bash", text: CLEANED, isCleaned: true, isError: false, exitCode: 0 },
        { name: "read", text: CLEANED, isCleaned: true, isError: false },
        { name: "read", text: expect.stringContaining("a short file") },
        { name: "bash", text: CLEANED, isCleaned: true, isError: true, exitCode: 3 },
        // There was nothing.
        { name: "bash", exitCode: 0, text: expect.not.stringContaining(CLEANED) },
      ]);
      expect(yield* kept).toEqual({ hasPrinted: false, sessions: 0 });
      const { threads: found } = yield* (yield* Search).find({ words: "echo hazelnuts" });
      expect(found.map(({ threadId }) => threadId)).toContain(id);
    }),
  );

  it.effect("goes on in one that was cleaned up, in a new session that knows the conversation", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const made = yield* withCommand();
      yield* rested(made, 31);
      yield* sweep(30);
      const said = yield* say(made.id, "and what now?");
      expect(said.map(({ content }) => content._tag)).toEqual(
        expect.arrayContaining(["Handover", "User", "Assistant"]),
      );
      // Nothing went wrong there, so nobody is told that something was lost.
      expect(said.map(({ content }) => content)).toContainEqual(
        expect.objectContaining({ _tag: "Handover", because: "fork", way: "record" }),
      );
      const sessions =
        yield* sql`SELECT is_lost AS "isLost" FROM engine_sessions WHERE thread_id = ${made.id} ORDER BY seq`;
      expect(sessions).toEqual([{ isLost: true }, { isLost: false }]);

      // What came since is not old, and goes once it is.
      yield* say(made.id, call("bash", { at: made.env.name, command: "echo chestnuts" }));
      yield* sweep(30);
      expect((yield* printedIn(made.id)).at(-1)).toContain("chestnuts");
      yield* rested(made, 31);
      yield* sweep(30);
      expect(yield* printedIn(made.id)).toEqual([CLEANED, CLEANED]);
    }),
  );

  it.effect("takes threads of settled projects where nothing goes on, as old as the setting says", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const projects = yield* Projects;
      const names = [
        "itself",
        "said",
        "young",
        "open",
        "news",
        "pinned",
        "snoozed",
        "above",
        "works",
        "awaits",
      ] as const;
      const made = new Map<string, Effect.Success<ReturnType<typeof withCommand>>>();
      for (const name of names) {
        const one = yield* withCommand(name);
        yield* rested(one, name === "young" ? 29 : 31);
        made.set(name, one);
      }
      const of = (name: (typeof names)[number]) => Effect.fromNullishOr(made.get(name));
      const [said, news, pinned, above] = [
        yield* of("said"),
        yield* of("news"),
        yield* of("pinned"),
        yield* of("above"),
      ];
      const [open, snoozed, works, awaits] = [
        yield* of("open"),
        yield* of("snoozed"),
        yield* of("works"),
        yield* of("awaits"),
      ];
      yield* sql`UPDATE threads SET unread = true WHERE id = ANY(${[said.id, news.id]}::uuid[])`;
      yield* settle(said);
      yield* projects.configure(open.projectId, { settleAfterDays: 0 });
      // Also where somebody had said that they are done.
      yield* settle(pinned);
      yield* settle(snoozed);
      yield* projects.pin([pinned.projectId]);
      yield* projects.update(snoozed.projectId, { snoozedUntil: Date.now() + 3_600_000 });
      // Somebody works in what is inside of it.
      yield* unasked([], above.projectId);
      yield* settle(works);
      yield* sql`UPDATE threads SET state = 'running' WHERE id = ${works.id}`;
      yield* settle(awaits);
      automated.push({ threadId: awaits.id, id: "1", name: "Each Monday", kind: "repeats", since: 0 });

      const cleaned = Effect.map(
        Effect.forEach(names, (name) => Effect.flatMap(of(name), ({ id }) => isCleaned(id))),
        (all) => names.filter((_, index) => all[index]),
      );
      yield* sweep(undefined);
      yield* sweep(90);
      expect(yield* cleaned).toEqual([]);
      yield* sweep(30);
      expect(yield* cleaned).toEqual(["itself", "said"]);
      yield* sql`UPDATE threads SET state = 'idle' WHERE id = ${works.id}`;
      automated.length = 0;
    }),
  );

  it.effect("leaves one alone that asks the person something, and one where somebody wrote just now", () =>
    Effect.gen(function* () {
      const [asks, wrote] = [yield* withCommand(), yield* withCommand()];
      yield* askedFor(asks.id, call("ask_for_credential", { need: "To buy", kind: "token", service: "a shop" }));
      yield* rested(asks, 31);
      yield* settle(asks);
      yield* sweep(30);
      // The sweep had looked before that.
      yield* Effect.provide(
        Effect.flatMap(OldThreadStore, (store) => store.clean(wrote.id, 30)),
        OldThreadStoreLive,
      );
      expect(yield* Effect.forEach([asks.id, wrote.id], isCleaned)).toEqual([false, false]);
    }),
  );

  it.effect("leaves a fork what it shows, until that is old as well", () =>
    Effect.gen(function* () {
      const made = yield* withCommand();
      const fork = yield* (yield* Threads).fork(made.id);
      const both = Effect.forEach([made.id, fork.id], isCleaned);
      yield* rested(made, 31);
      yield* settle(made);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE threads SET updated_at = ${yield* now} WHERE id = ${fork.id}`;
      yield* sweep(30);
      expect(yield* both).toEqual([false, false]);
      yield* rested(fork, 31);
      yield* sweep(30);
      expect(yield* both).toEqual([true, true]);
    }),
  );

  it.effect("cleans up what is inside of a project that goes on", () =>
    Effect.gen(function* () {
      const made = yield* withCommand("inside", true);
      yield* rested(made, 31);
      yield* sweep(30);
      expect(yield* isCleaned(made.id)).toBe(true);
    }),
  );
});
