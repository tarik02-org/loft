// @module-tag database
import { waitFor } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { linesIn, resultOf, texts } from "./support/plain.ts";

// What becomes of commands without an agent is in `terminals.test.ts`.
layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("takes up after a restart what the stopped server had not answered", () =>
    Effect.gen(function* () {
      const id = yield* onServer(
        Effect.gen(function* () {
          const created = yield* thread();
          yield* say(created.id, "before");
          yield* (yield* Threads).enqueue(created.id, { source: "user", text: "sent while nobody ran" });
          return created.id;
        }),
      );
      yield* restart();
      const items = yield* onServer(
        Effect.gen(function* () {
          const all = yield* settled(id, 0);
          return all.length > 5 ? all : [...all, ...(yield* settled(id, all.at(-1)?.position ?? 0))];
        }),
      );
      expect(texts(items).join()).toContain("before");
      expect(items.at(-1)?.content).toMatchObject({
        _tag: "Assistant",
        text: expect.stringContaining("sent while nobody ran"),
      });
    }),
  );

  it.effect("goes on with a command that ran while the server restarted, without running it again", () =>
    Effect.gen(function* () {
      const { id, cwd } = yield* onServer(
        Effect.gen(function* () {
          const { id: zoneId } = yield* zone;
          const env = yield* environment(zoneId);
          const created = yield* thread([env]);
          yield* start(
            created.id,
            `$ cd ${env.cwd}; for i in 1 2 3 4 5 6; do echo tick-$i | tee -a log; sleep 0.4; done; echo finished`,
          );
          yield* linesIn(`${env.cwd}/log`, 2);
          return { id: created.id, cwd: env.cwd };
        }),
      );
      yield* restart();
      const items = yield* onServer(
        Effect.gen(function* () {
          const seen = yield* settled(id, 0);
          expect(yield* linesIn(`${cwd}/log`, 6)).toBe(6);
          return seen;
        }),
      );
      const result = resultOf(items);
      expect(result).toMatchObject({ isError: false });
      for (const line of ["tick-1", "tick-6", "finished"]) {
        expect(result?.text).toContain(line);
      }
    }),
  );

  it.effect("marks where a person stopped the agent", () =>
    onServer(
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const env = yield* environment(zoneId);
        const { id } = yield* thread([env]);
        yield* start(id, "$ echo so far; sleep 60");
        // Its result has what was shown until then.
        yield* (yield* ThreadEvents).after(id, null).pipe(
          Stream.takeUntil(
            (event) => event._tag === "Live" && event.live.tools.some((tool) => tool.output.includes("so far")),
          ),
          Stream.runDrain,
          waitFor("what it printed to be shown"),
        );
        yield* (yield* AgentRunner).stop(id);
        const stopped = resultOf(yield* settled(id, 0));
        expect(stopped).toMatchObject({ isError: true, stopped: true, text: "so far" });
        expect(stopped).not.toHaveProperty("exitCode");
      }),
    ),
  );
});
