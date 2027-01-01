import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { threadOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import type { Approval } from "@loft/plugin/server/Approvers";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../catalog/Catalog.ts";
import { History } from "../history/History.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import { makeApproving } from "./ApprovingLive.ts";
import { MayAsks } from "./MayAsks.ts";
import { Requests } from "./Requests.ts";

const ID = ThreadId.make("00000000-0000-4000-8000-000000000001");
const ACTION = { kind: "tool.call", target: "pulls/merge", detail: "#12" } as const;
const quoted = (position: number) =>
  ({ id: `${ID}/${position}/text/0-5`, words: "Merge", who: "person", at: 1, thread: null }) as const;

it.effect("asks an approver again about what is left open only once the agent names something else for it", () =>
  Effect.gen(function* () {
    let turn = "one";
    let asked = 0;
    const said = { position: 0, createdAt: 1, content: { _tag: "User", text: "Merge #12" } } as const;
    const around = Layer.mergeAll(
      Layer.mock(Catalog, { settings: Effect.succeed({}) }),
      Layer.mock(Ceilings, {}),
      Layer.mock(History, {
        openTurn: () => Effect.sync(() => ({ key: turn, items: [] })),
        exchanges: (_id, { isOfAgents = false }) =>
          Effect.succeed(isOfAgents ? [] : [{ said, sentAt: 1, key: null, after: [], isAfterOthers: false }]),
        itemsAround: () => Effect.succeed([said]),
      }),
      Layer.mock(MayAsks, {}),
      Layer.mock(Projects, { equipped: () => Effect.succeed({ settings: { approverInstructions: [] } } as never) }),
      Layer.mock(Requests, {
        ofThread: () => Effect.succeed([]),
        declined: () => Effect.succeed([]),
        allowedOnce: () => Effect.succeed([]),
        openInWork: () => Effect.succeed([{ threadId: ID, action: ACTION, about: null, isLeft: true, createdAt: 5 }]),
      }),
      Layer.mock(Threads, {
        get: () => Effect.succeed(threadOf(ID)),
        meta: () => Effect.succeed(threadOf(ID)),
        workFrom: () => Effect.succeed([threadOf(ID)]),
      }),
    );
    yield* Effect.gen(function* () {
      const approving = yield* makeApproving();
      yield* approving.register(PluginId.make("judge"), {
        title: "The judge",
        decide: () => Effect.sync((): Approval => ({ _tag: "Ask", reason: String((asked += 1)) })),
      });
      const decide = approving.decide({
        threadId: ID,
        projectId: ProjectId.make("p"),
        action: ACTION,
        category: "dangerous",
      });
      expect(yield* decide).toBeUndefined();
      yield* approving.goBy(ID, [quoted(0)]);
      expect(yield* decide).toMatchObject({ approval: { _tag: "Ask" } });
      // Until a model says something else is no reason.
      expect(yield* decide).toBeUndefined();
      yield* approving.goBy(ID, [quoted(0)]);
      expect(yield* decide).toBeUndefined();
      expect(asked).toBe(1);

      for (let position = 1; position <= 1024; position++) {
        yield* approving.goBy(ID, [quoted(position)]);
        yield* decide;
      }
      expect(yield* decide).toBeUndefined();
      yield* approving.goBy(ID, [quoted(0)]);
      expect(yield* decide).toMatchObject({ approval: { _tag: "Ask" } });

      turn = "two";
      expect(yield* approving.goesBy(ID)).toEqual([]);
    }).pipe(Effect.provide(around), Effect.scoped);
  }),
);
