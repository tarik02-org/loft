import { ThreadId } from "@loft/domain/Thread";
import { LeaseLost } from "@loft/engine/Engine";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AgentSessions } from "../src/agent/AgentSessions.ts";
import type { AgentSession } from "../src/agent/AgentSessions.ts";
import { makeWithFreshSession } from "../src/agent/freshSession.ts";

const ID = ThreadId.make("00000000-0000-4000-8000-000000000001");

/** Sessions by their number, each until it is dropped. */
const begun = Effect.fnUntraced(function* (over: AgentSession["over"] = Effect.never) {
  const seen: Array<string> = [];
  let nth = 1;
  const use = yield* Effect.provide(
    makeWithFreshSession,
    Layer.mock(AgentSessions, {
      stops: () => 0,
      get: () => Effect.sync(() => ({ over, nth }) as unknown as AgentSession),
      drop: () =>
        Effect.sync(() => {
          seen.push(`drops ${nth}`);
          nth += 1;
        }),
    }),
  );
  return { seen, use };
});
const nthOf = (session: AgentSession) => (session as unknown as { readonly nth: number }).nth;

it.effect("opens another session once where the first cannot work as is set now, and asks before each", () =>
  Effect.gen(function* () {
    const { seen, use } = yield* begun();
    const wait = Effect.sync(() => void seen.push("may open"));
    const work = (isStale: (nth: number) => boolean) => (session: AgentSession) =>
      Effect.sync(() => {
        seen.push(`uses ${nthOf(session)}`);
        return isStale(nthOf(session));
      });
    yield* use(
      ID,
      work((nth) => nth === 1),
      wait,
    );
    expect(seen.splice(0)).toEqual(["may open", "uses 1", "drops 1", "may open", "uses 2"]);
    yield* use(
      ID,
      work(() => false),
      wait,
    );
    expect(seen).toEqual(["may open", "uses 2"]);
  }),
);

it.effect("does not wait for work in a session that is over", () =>
  Effect.gen(function* () {
    const { use } = yield* begun(Effect.fail(new LeaseLost({ threadId: ID })));
    const failed = yield* Effect.flip(use(ID, () => Effect.never));
    expect(failed).toMatchObject({ _tag: "LeaseLost" });
  }),
);
