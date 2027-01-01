// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, outcomeIn, quiet, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, linesIn, make, resultOf, untilMade } from "./support/plain.ts";
import { itemsOf } from "./support/threads.ts";

const OPTIONS = { eventQuiet: "100 millis" } as const;

const script = (code: string, background = false) => call("codemode", { code, ...(background ? { background } : {}) });
const emittedIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) =>
    content._tag === "Wake"
      ? content.happenings.flatMap((one) => (one._tag === "Emitted" ? [`${one.call}: ${one.text}`] : []))
      : [],
  );
/** Waits until its agent was told of so many results, and rests. */
const told = Effect.fnUntraced(function* (id: Thread.ThreadId, count: number) {
  const looked = Effect.gen(function* () {
    const { state } = yield* (yield* Threads).get(id);
    return { state, texts: emittedIn(yield* itemsOf(id)) };
  });
  const { texts } = yield* looked.pipe(
    waitUntil(
      `thread ${id} at rest with ${count} results of its script`,
      (now) => now.state !== "running" && now.texts.length >= count,
    ),
  );
  return texts;
});
const place = Effect.fnUntraced(function* () {
  const env = yield* environment((yield* zone).id);
  const { id, projectId } = yield* thread([env]);
  const wait = (file: string) => `await tools.bash({ command: ${JSON.stringify(untilMade(`${env.cwd}/${file}`))} });`;
  return { env, id, projectId, wait };
});

// What the agent gets with the result is in `scriptsKept.test.ts`. Here a thread is told of it.
layer(LoftThatStops(OPTIONS), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("goes on beside an agent that did not wait, which is told of each result once, also over a restart", () =>
    Effect.gen(function* () {
      const { id, cwd, result, first } = yield* onServer(
        Effect.gen(function* () {
          const { env, id: threadId, wait } = yield* place();
          const code = `emit("one"); ${wait("go")} emit("two"); emit("quiet", { wake: false }); ${wait("end")} emit("three"); return "end";`;
          const answered = resultOf(yield* say(threadId, script(code, true)));
          return { id: threadId, cwd: env.cwd, result: answered, first: yield* told(threadId, 1) };
        }),
      );
      yield* restart(OPTIONS);
      const seen = yield* onServer(
        Effect.gen(function* () {
          yield* make(`${cwd}/go`);
          const second = yield* told(id, 2);
          yield* make(`${cwd}/end`);
          const outcome = yield* outcomeIn(id);
          return { second, outcome, all: emittedIn(yield* quiet(id, 0)) };
        }),
      );
      expect(result).toMatchObject({ left: "goesOn" });
      expect(result?.text).toContain("call-1");
      expect(first).toEqual(["call-1: one"]);
      expect(seen.second).toEqual(["call-1: one", "call-1: two"]);
      // The last one comes by itself, or with the outcome if that was sooner.
      const last = [...seen.all.slice(2), ...seen.outcome.text.split("\n")];
      expect(last.map((text) => text.replace("call-1: ", ""))).toEqual(["three", "end"]);
      expect(seen.outcome.state).toBe("done");
    }),
  );

  it.effect("wakes for an explicit emit even when the script finishes quietly", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* place();
        yield* say(id, script('emit("need help"); done({ wake: false });', true));
        expect(yield* told(id, 1)).toEqual(["call-1: need help"]);
      }),
    ),
  );

  it.effect("keeps what a script had handed out when a person stops it, and tells it with their next message", () =>
    onServer(
      Effect.gen(function* () {
        const { env, id } = yield* place();
        yield* start(
          id,
          script(`emit("found one"); await tools.bash({ command: "echo > ${env.cwd}/log; sleep 60" });`),
        );
        yield* linesIn(`${env.cwd}/log`, 1);
        yield* (yield* AgentRunner).stop(id);
        yield* quiet(id, 0);
        const known = yield* say(id, "?");
        const seen = JSON.stringify(known.map(({ content }) => content));
        expect(seen).toContain("found one");
      }),
    ),
  );
});
