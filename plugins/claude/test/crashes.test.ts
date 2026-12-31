// @module-tag database
import * as Layer from "effect/Layer";
// @module-tag slow

import { call, newSession, until } from "@loft/engine/testing/kit";
import { CallId } from "@loft/domain/CallId";
import type { EngineSessionId } from "@loft/domain/Engine";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { runSessionStoreConformance } from "@anthropic-ai/claude-agent-sdk/testing";
import type { EngineEvent, OpenOptions, Sink } from "@loft/engine/Engine";
import * as Tool from "@loft/engine/Tool";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect, it } from "@effect/vitest";

import { isRunning } from "../src/server/processes.ts";
import { makeSessionRows } from "../src/server/SessionRows.ts";
import { findProgram, hasProgram } from "../src/testing/hasProgram.ts";
import { MODEL } from "./kit.ts";
import { Api, engineOf, makeKept, WithProgram, newId, talk } from "./talk.ts";
import type { Kept } from "./talk.ts";
import { forFile } from "@loft/domain/testing/forFile";

// `docs/internals/harnesses.md`, "After a crash". A server that stops is a scope that closes with what it was at; one
// that is killed is in `packages/server/test/claudeServer.test.ts`.

const runtime = await forFile(Layer.build(WithProgram));

type Services = Layer.Success<typeof WithProgram>;
const run = <A, E>(effect: Effect.Effect<A, E, Services | Scope.Scope>) =>
  Effect.provideContext(Effect.scoped(effect), runtime);

/** Waits until so many lines like this are in the engine's record: the program hands over what it writes down later. */
const written = (kept: Kept, isIt: (text: string) => boolean, count = 1) =>
  Effect.gen(function* () {
    const entries = yield* (yield* makeSessionRows(kept.native())).load("");
    return entries.filter(({ entry }) => isIt(JSON.stringify(entry))).length;
  }).pipe(waitUntil(`${count} such lines in the record`, (found) => found >= count));
const isCall = (text: string) => text.includes('"tool_use"');

const makeWaiting = (name = "wait", readOnly = true) => {
  const go = Deferred.makeUnsafe<void>();
  const began: Array<string> = [];
  const tool = Tool.make({
    name,
    description: name,
    input: Schema.Struct({}),
    resumable: true,
    readOnly,
    run: (_input, { callId }) =>
      Effect.andThen(
        Effect.sync(() => void began.push(callId)),
        Effect.as(Deferred.await(go), "waited"),
      ),
  });
  return { tool, began, letGo: Deferred.succeed(go, undefined) };
};
const quick = Tool.make({
  name: "quick",
  description: "quick",
  input: Schema.Struct({}),
  run: () => Effect.succeed("quick is done"),
});

/** What Loft asks an engine about when it opens the session again, of a turn that did not end. */
const again = (kept: Kept, id: EngineSessionId, messages: ReadonlyArray<string>): Partial<OpenOptions> => ({
  id,
  from: { _tag: "Resume", native: kept.native() },
  unsure: { messages, items: kept.events.flatMap((event) => ("nativeId" in event ? [event.nativeId] : [])) },
});
const tell = (kept: Kept) =>
  kept.once().flatMap((event) => {
    if (event._tag === "Opened" || event._tag === "ForkPoint") {
      return [];
    }
    if (event._tag !== "Item") {
      return [event._tag === "Ended" ? event.state : event._tag];
    }
    return [event.content._tag === "Assistant" && event.content.toolCalls.length > 0 ? "calls" : event.content.text];
  });
/** The model of each count of tokens. */
const modelsOf = (kept: Kept) =>
  kept.events.flatMap((event) => ("used" in event ? Object.keys(event.used.models) : []));
const late = (callId: string, name: string, text: string) => ({
  callId: CallId.make(callId),
  name,
  output: { text },
  isError: false,
});

/** A program that writes down its ID, so that it can be killed as the system would. */
const killable = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const command = `${folder}/program`;
  const script = `#!/bin/sh\necho $$ > '${folder}/pid'\nexec '${yield* findProgram}' "$@"\n`;
  yield* fs.writeFileString(command, script, { mode: 0o755 });
  const pid = Effect.map(fs.readFileString(`${folder}/pid`), Number);
  const signal = (name: NodeJS.Signals) => Effect.map(pid, (id) => process.kill(id, name));
  return { command, pid, kill: signal("SIGKILL"), freeze: signal("SIGSTOP") };
});

describe.skipIf(!hasProgram)("a program that is killed", () => {
  it.live("breaks the session in a call, which goes on in the next one with what the call came to", () =>
    Effect.gen(function* () {
      const { broke, held, finished, story, asked } = yield* run(
        Effect.gen(function* () {
          const { command, kill } = yield* killable;
          const kept = makeKept();
          const id = newSession();
          const waiting = [makeWaiting("one"), makeWaiting("two")] as const;
          const tools = [quick, ...waiting.map(({ tool }) => tool)];
          const first = yield* Scope.fork(yield* Effect.scope);
          const { say, submit, session } = yield* Scope.provide(
            talk(yield* engineOf({ command }), kept, { id, tools }),
            first,
          );
          yield* say("hello", "m1");
          yield* submit(`${call("one")}\n${call("two")}`, "m2");
          yield* until("both calls", () => waiting.every(({ began }) => began.length === 1));
          yield* written(kept, isCall, 2);
          yield* kill;
          const error = yield* Effect.flip(session.settled);
          yield* Scope.close(first, Exit.void);

          const second = yield* talk(yield* engineOf(), kept, { tools, ...again(kept, id, ["m2"]) });
          const calls = waiting.map(({ began }, index) =>
            late(began[0] ?? "", index === 0 ? "one" : "two", `late ${index}`),
          );
          const isFinished = yield* second.session.finish?.(calls) ?? Effect.succeed(false);
          yield* second.session.settled;
          const { requests } = yield* Api;
          return {
            broke: error._tag,
            held: [...second.session.held].includes("m2"),
            finished: isFinished,
            story: tell(kept),
            asked: JSON.stringify(requests.at(-1)?.body["messages"]),
          };
        }),
      );
      expect({ broke, held, finished }).toEqual({ broke: "EngineFailed", held: true, finished: true });
      expect(story).toEqual([
        "Taken",
        "You said: hello",
        "done",
        "Taken",
        "calls",
        "calls",
        "late 0",
        "late 1",
        "Done.",
        "done",
      ]);
      expect(asked).toMatch(/late 0.*late 1/);
      expect(asked).not.toContain("interrupted");
    }),
  );

  it.live("loses the answer that it was writing, and knows the message", () =>
    Effect.gen(function* () {
      const { held, known } = yield* run(
        Effect.gen(function* () {
          const { command, kill } = yield* killable;
          const kept = makeKept();
          const id = newSession();
          const first = yield* Scope.fork(yield* Effect.scope);
          const { submit, session } = yield* Scope.provide(talk(yield* engineOf({ command }), kept, { id }), first);
          yield* submit("pears ".repeat(2000), "m1");
          yield* until("some words of an answer", () => (kept.lives.at(-1)?.partial?.text.length ?? 0) > 20);
          yield* written(kept, (text) => text.includes("pears"));
          yield* kill;
          yield* Effect.flip(session.settled);
          yield* Scope.close(first, Exit.void);
          const second = yield* talk(yield* engineOf(), kept, again(kept, id, ["m1"]));
          yield* second.say("?", "m2");
          return { held: [...second.session.held], known: kept.answers().at(-1) };
        }),
      );
      expect(held).toContain("m1");
      expect(known).toMatch(/pears.*\| \?$/s);
    }),
  );

  it.live("matters to nobody while it has nothing to do", () =>
    Effect.gen(function* () {
      const story = yield* run(
        Effect.gen(function* () {
          const { command, pid, kill } = yield* killable;
          const kept = makeKept();
          const { say } = yield* talk(yield* engineOf({ command }), kept);
          yield* say("pears");
          const id = yield* pid;
          yield* kill;
          yield* Effect.sync(() => isRunning(id)).pipe(waitUntil("it to be gone", (runs) => !runs));
          yield* say("?");
          return tell(kept);
        }),
      );
      expect(story).toEqual(["Taken", "You said: pears", "done", "Taken", "I know: pears | ?", "done"]);
    }),
  );

  it.live("matters to nobody either if a message was sent to it before that was noticed", () =>
    Effect.gen(function* () {
      const story = yield* run(
        Effect.gen(function* () {
          const { command, kill, freeze } = yield* killable;
          const kept = makeKept();
          const { say, submit, session } = yield* talk(yield* engineOf({ command }), kept);
          yield* say("pears");
          // It is sent the message, and reads no more than a dead one.
          yield* freeze;
          yield* submit("?");
          // oxlint-disable-next-line loft/tests-wait -- nobody sees what was sent to a program that does not read
          yield* Effect.sleep("200 millis");
          yield* kill;
          yield* session.settled;
          return tell(kept);
        }),
      );
      expect(story).toEqual(["Taken", "You said: pears", "done", "Taken", "I know: pears | ?", "done"]);
    }),
  );
});

it.live.skipIf(!hasProgram)("comes to rest while one of two commands runs, as the other has not begun", () =>
  Effect.gen(function* () {
    const began = yield* run(
      Effect.gen(function* () {
        const [one, two] = [makeWaiting("one", false), makeWaiting("two", false)];
        const { submit, session } = yield* talk(yield* engineOf(), makeKept(), { tools: [one.tool, two.tool] });
        yield* submit(`${call("one")}\n${call("two")}`);
        yield* until("the first command", () => one.began.length === 1);
        yield* waitFor("the session to rest")(session.pause ?? Effect.never);
        return [one.began.length, two.began.length];
      }),
    );
    expect(began).toEqual([1, 0]);
  }),
);

it.live.skipIf(!hasProgram)("comes to rest after a stop that a program which hangs did not answer", () =>
  Effect.gen(function* () {
    const ended = yield* run(
      Effect.gen(function* () {
        const { command, freeze } = yield* killable;
        const kept = makeKept();
        const { submit, session } = yield* talk(yield* engineOf({ command }), kept);
        yield* submit("pears ".repeat(4000).trim());
        yield* until("the first words of an answer", () => kept.lives.some(({ partial }) => partial !== null));
        yield* freeze;
        yield* session.stop;
        yield* waitFor("the session to rest")(session.pause ?? Effect.never);
        return kept.once().at(-1);
      }),
    );
    expect(ended).toMatchObject({ _tag: "Ended", state: "stopped" });
  }),
);

it.live.skipIf(!hasProgram)("kills a program that hangs, once its session is closed", () =>
  Effect.gen(function* () {
    const isLeft = yield* run(
      Effect.gen(function* () {
        const { command, pid, freeze } = yield* killable;
        const first = yield* Scope.fork(yield* Effect.scope);
        const { say } = yield* Scope.provide(talk(yield* engineOf({ command }), makeKept()), first);
        yield* say("pears");
        const id = yield* pid;
        yield* freeze;
        yield* Scope.close(first, Exit.void);
        return yield* Effect.sync(() => isRunning(id)).pipe(waitUntil("it to be killed", (runs) => !runs));
      }),
    );
    expect(isLeft).toBe(false);
  }),
);

/** Loft's record breaks off where `isLast` says, as when the server stops between the engine's record and its own. */
const cutting = (kept: Kept, isLast: (event: EngineEvent) => boolean) => {
  const cut = Deferred.makeUnsafe<void>();
  const record: Sink["record"] = (events) => {
    if (events.some(isLast)) {
      Deferred.doneUnsafe(cut, Effect.void);
      return Effect.never;
    }
    return kept.sink.record(events);
  };
  return { sink: { ...kept.sink, record }, cut: Deferred.await(cut) };
};
const isAnswer = (event: EngineEvent) =>
  event._tag === "Item" && event.content._tag === "Assistant" && event.content.toolCalls.length === 0;

describe.skipIf(!hasProgram)("a server that stops between the engine's record and Loft's", () => {
  it.live.each([
    ["of the answer", isAnswer],
    ["of the message", (event: EngineEvent) => event._tag === "Taken"],
    ["of the end", (event: EngineEvent) => event._tag === "Ended"],
  ] as const)("is told what it missed: that %s", ([_name, isLast]) =>
    Effect.gen(function* () {
      const { story, models, counted, answers } = yield* run(
        Effect.gen(function* () {
          const kept = makeKept();
          const id = newSession();
          const { sink, cut } = cutting(kept, isLast);
          const { requests } = yield* Api;
          const before = requests.length;
          const first = yield* Scope.fork(yield* Effect.scope);
          const { submit } = yield* Scope.provide(talk(yield* engineOf(), kept, { id, sink, tools: [quick] }), first);
          yield* submit(call("quick"), "m1");
          yield* cut;
          // The program goes on, as nothing tells it to wait.
          // oxlint-disable-next-line loft/tests-wait -- how far the program goes on by itself is what is tried
          yield* Effect.sleep("500 millis");
          yield* Scope.close(first, Exit.void);
          const { session, say } = yield* talk(yield* engineOf(), kept, { ...again(kept, id, ["m1"]), tools: [quick] });
          yield* session.settled;
          const missed = tell(kept);
          // What was used just before may only be told with what comes next.
          yield* say("?", "m2");
          return {
            story: missed,
            models: modelsOf(kept),
            counted: kept
              .once()
              .flatMap((event) => ("used" in event ? Object.values(event.used.models).map(({ input }) => input) : []))
              .reduce((sum, input) => sum + input, 0),
            answers: requests.length - before,
          };
        }),
      );
      expect([...new Set(models)]).toEqual([MODEL]);
      // The stand-in says of each that it read a hundred.
      expect(counted).toBe(answers * 100);
      // Without having seen the call, Loft let nobody run it.
      expect(story).toEqual(
        _name === "of the message" ? ["Taken", "calls"] : ["Taken", "calls", "quick is done", "Done.", "done"],
      );
    }),
  );

  it.live("knows a message that it was given and did not take, and answers it once", () =>
    Effect.gen(function* () {
      const { held, story } = yield* run(
        Effect.gen(function* () {
          const kept = makeKept();
          const id = newSession();
          const engine = yield* engineOf();
          const waiting = makeWaiting();
          const first = yield* Scope.fork(yield* Effect.scope);
          const { submit } = yield* Scope.provide(talk(engine, kept, { id, tools: [waiting.tool] }), first);
          yield* submit(call("wait"), "m1");
          yield* until("the call that waits", () => waiting.began.length === 1);
          yield* written(kept, isCall);
          yield* submit("and then", "m2");
          yield* Scope.close(first, Exit.void);
          const { session } = yield* talk(engine, kept, { ...again(kept, id, ["m1", "m2"]), tools: [waiting.tool] });
          yield* session.submit({ id: "m2", text: "and then", images: [] });
          yield* session.finish?.([late(waiting.began[0] ?? "", "wait", "waited")]) ?? Effect.void;
          yield* session.settled;
          return { held: [...session.held].filter((one) => /^m\d$/.test(one)), story: tell(kept) };
        }),
      );
      expect(held).toEqual(["m1", "m2"]);
      expect(story.filter((one) => one === "Taken")).toHaveLength(2);
      expect(story).toContain("waited");
      expect(story).toContain("You said: and then");
    }),
  );
});

/** The server was killed before the SDK handed over these lines. */
const losing = (native: string, isKept: (text: string) => boolean) =>
  Effect.gen(function* () {
    const rows = yield* makeSessionRows(native);
    const entries = (yield* rows.load("")).map(({ entry }) => entry);
    const upTo = entries.findIndex((entry) => !isKept(JSON.stringify(entry)));
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM plugin_claude.entries WHERE session_id = ${native}`;
    yield* rows.append(Effect.void, "", entries.slice(0, upTo));
  });

describe.skipIf(!hasProgram)("a record that lost its end", () => {
  it.live("says so of what Loft knows, takes no result for it, and goes on with what it is told instead", () =>
    Effect.gen(function* () {
      const { held, finished, known } = yield* run(
        Effect.gen(function* () {
          const kept = makeKept();
          const id = newSession();
          const engine = yield* engineOf();
          const waiting = makeWaiting();
          const first = yield* Scope.fork(yield* Effect.scope);
          const { submit } = yield* Scope.provide(talk(engine, kept, { id, tools: [waiting.tool] }), first);
          yield* submit(call("wait"), "m1");
          yield* until("the call that waits", () => waiting.began.length === 1);
          yield* written(kept, isCall);
          yield* Scope.close(first, Exit.void);
          yield* losing(kept.native(), (text) => !text.includes('"tool_use"'));
          const { session, say } = yield* talk(engine, kept, again(kept, id, ["m1"]));
          const before = kept.events.length;
          const isFinished = yield* session.finish?.([late(waiting.began[0] ?? "", "wait", "waited")]) ?? Effect.void;
          const nothing = kept.events.length === before;
          yield* say("?", "m2");
          const calls = kept.events.flatMap((event) =>
            event._tag === "Item" && event.content._tag === "Assistant" && event.content.toolCalls.length > 0
              ? [event.nativeId]
              : [],
          );
          return {
            held: [session.held.has("m1"), calls.some((name) => session.held.has(name))],
            finished: [isFinished, nothing],
            known: kept.answers().at(-1),
          };
        }),
      );
      expect(held).toEqual([true, false]);
      expect(finished).toEqual([false, true]);
      expect(known).toBe(`I know: ${call("wait")} | ?`);
    }),
  );
});

it.live.skipIf(!hasProgram)("counts the tokens of each run once, also after a restart", () =>
  Effect.gen(function* () {
    const used = yield* run(
      Effect.gen(function* () {
        const kept = makeKept();
        const id = newSession();
        const engine = yield* engineOf();
        yield* Effect.scoped(Effect.flatMap(talk(engine, kept, { id }), ({ say }) => say("one")));
        const { say } = yield* talk(engine, kept, { ...again(kept, id, []) });
        yield* say("two");
        return kept.events.flatMap((event) =>
          "used" in event ? Object.entries(event.used.models).map(([model, { input }]) => ({ model, input })) : [],
        );
      }),
    );
    expect(used).toEqual([
      { model: MODEL, input: 100 },
      { model: MODEL, input: 100 },
    ]);
  }),
);

describe.skipIf(!hasProgram)("the SDK's own tests of a store", () => {
  const tests: Array<readonly [string, () => void | Promise<void>]> = [];
  // The SDK takes promises.
  const asked = Effect.runPromiseWith(runtime);
  runSessionStoreConformance(
    () => {
      const rows = new Map<string, ReturnType<typeof makeSessionRows>>();
      const prefix = newId();
      const of = Effect.fnUntraced(function* (at: { readonly projectKey: string; readonly sessionId: string }) {
        const key = `${at.projectKey}/${at.sessionId}`;
        const known = rows.get(key);
        if (known !== undefined) {
          return yield* known;
        }
        // Whoever comes meanwhile gets the same one.
        const made = yield* Effect.cached(
          Effect.tap(makeSessionRows(`${prefix}/${key}`), (one) => one.begin(undefined)),
        );
        rows.set(key, made);
        return yield* made;
      });
      return Promise.resolve({
        append: (key, entries) =>
          asked(Effect.flatMap(of(key), (made) => Effect.asVoid(made.append(Effect.void, key.subpath ?? "", entries)))),
        load: (key) =>
          asked(
            Effect.map(
              Effect.flatMap(of(key), (made) => made.load(key.subpath ?? "")),
              (all) => (all.length === 0 ? null : all.map(({ entry }) => entry)),
            ),
          ),
        listSubkeys: (key) => asked(Effect.flatMap(of(key), (made) => made.subpaths)),
      });
    },
    { test: (name: string, body: () => void | Promise<void>) => void tests.push([name, body]) },
  );
  // They throw what is wrong themselves.
  it.live.each(tests)("%s", ([_name, body]) =>
    Effect.promise(() => expect(Promise.resolve(body())).resolves.toBeUndefined()),
  );
});

it.live.skipIf(!hasProgram)(
  "says with Claude Code's prompt whose tools it means, once that says that there are none",
  () =>
    Effect.gen(function* () {
      const bodies = yield* run(
        Effect.gen(function* () {
          const { requests } = yield* Api;
          const kept = makeKept();
          const id = newSession();
          const wait = makeWaiting();
          const chosen = { tools: [wait.tool], settings: { options: { prompt: "claudeCode" } } };
          const engine = yield* engineOf();
          const first = yield* Scope.fork(yield* Effect.scope);
          const { submit } = yield* Scope.provide(talk(engine, kept, { id, ...chosen }), first);
          yield* submit(call("wait"), "m1");
          yield* until("the call", () => wait.began.length === 1);
          yield* written(kept, isCall);
          yield* Scope.close(first, Exit.void);
          const from = requests.length;
          const { session } = yield* talk(engine, kept, { ...again(kept, id, ["m1"]), ...chosen });
          yield* session.finish?.([late(wait.began[0] ?? "", "wait", "waited")]) ?? Effect.void;
          yield* session.settled;
          return requests.slice(from).map(({ body }) => body);
        }),
      );
      expect(bodies).toHaveLength(1);
      // Its own words, which another version may change.
      expect(JSON.stringify(bodies[0]?.["messages"])).toContain("You have no tools that can run commands");
      expect(JSON.stringify(bodies[0]?.["system"])).toContain("that is about Claude Code's own");
    }),
);
