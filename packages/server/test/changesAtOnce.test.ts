// @module-tag database
import { ModelId } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Machines } from "../src/machines/Machines.ts";
import { Threads } from "../src/threads/Threads.ts";
import { awake, bringProvider, endMachines, folders } from "./support/kits/machinery.ts";
import { atOnce } from "./support/atOnce.ts";
import { thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

endMachines();

/** What is left of a thread when one change begins after another has written, and before that can be seen. */
const together = Effect.fnUntraced(function* <A, B, E1, E2, R1, R2>(
  id: Thread.ThreadId,
  first: Effect.Effect<A, E1, R1>,
  second: Effect.Effect<B, E2, R2>,
) {
  yield* atOnce(first, second);
  return yield* (yield* Threads).get(id);
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps both of two changes to a thread that come at once", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id } = yield* thread();
      yield* threads.update(id, { unread: false });
      yield* threads.setState(id, "running");
      const ended = yield* together(id, threads.setState(id, "idle"), threads.update(id, { title: "Tides" }));
      const looked = yield* together(id, threads.update(id, { title: "Ebbs" }), threads.update(id, { unread: false }));
      const chosen = yield* together(
        id,
        threads.update(id, { model: ModelId.make("demo/other") }),
        threads.update(id, { effort: "low" }),
      );
      const seen = { ended, looked, chosen };
      // The run that ended has something new, whatever the thread is called by then.
      expect(seen.ended).toMatchObject({ title: "Tides", state: "idle", unread: true });
      expect(seen.looked).toMatchObject({ title: "Ebbs", unread: false });
      expect(seen.chosen).toMatchObject({ model: ModelId.make("demo/other"), effort: "low" });
    }),
  );

  it.effect("forks a thread as it is once a change to it is there", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id } = yield* thread();
      const [changed, fork] = yield* atOnce(threads.update(id, { title: "Tides" }), threads.fork(id));
      expect([changed.title, fork.title]).toEqual(["Tides", "Tides fork"]);
    }),
  );

  it.effect("gives the last place on a server to one of two who come at once, also from two servers of Loft", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of, (provider) => ({ ...provider, together: { sandboxes: 2 } }));
      const { projectId, templateId } = yield* awake(of);
      const one = Effect.result((yield* Machines).create({ templateId, projectId }));
      const [first, second] = yield* atOnce(one, one, "pg_advisory");
      expect([first._tag, second._tag]).toEqual(["Success", "Failure"]);
      expect(second).toMatchObject({ failure: { reason: { _tag: "AtLimit" } } });
    }),
  );
});
