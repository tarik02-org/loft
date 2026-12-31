// @module-tag database
import { now } from "@loft/database/time";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EngineId } from "@loft/domain/Engine";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { ContextStore } from "../src/context/ContextStore.ts";
import { ContextStoreLive } from "../src/context/ContextStoreLive.ts";
import { LOFT } from "../src/context/part.ts";
import { makeBranchStore } from "../src/history/BranchStoreLive.ts";
import { SessionStore } from "../src/history/SessionStore.ts";
import { SessionStoreLive } from "../src/history/SessionStoreLive.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";
import { PLAIN } from "./support/plainThread.ts";
import { forFile } from "./support/forFile.ts";

// Without a server, which would forget these sessions.
const database = await forFile(
  Layer.build(
    Layer.provideMerge(
      Layer.merge(SessionStoreLive, ContextStoreLive),
      Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, MigratedDatabase),
    ),
  ),
);

const ENGINE = EngineId.make("test");
const part = (id: string) => ({ id, source: LOFT, title: id, text: `text of ${id}` });

it.live("finds the sessions that nobody needs, also where one of them is broken", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.provideContext(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const store = yield* SessionStore;
        const [good, bad, needed] = [
          yield* store.addAside(ENGINE),
          yield* store.addAside(ENGINE),
          yield* store.addAside(ENGINE),
        ];
        yield* store.setNative(good, "n-1");
        yield* sql`UPDATE engine_sessions SET kept_until = ${yield* now} - interval '1 minute' WHERE id = ANY(${[good, bad]}::uuid[])`;
        const whole = yield* store.all;
        yield* sql`UPDATE engine_sessions SET engine = 'No Engine' WHERE id = ${bad}`;
        const gone = yield* store.gone;
        return { good, bad, needed, whole, gone, areAllRefused: Exit.isFailure(yield* Effect.exit(store.all)) };
      }),
      database,
    );
    expect(seen.whole.map(({ id }) => id)).toEqual([seen.good, seen.bad, seen.needed]);
    expect(seen.gone).toEqual([{ id: seen.good, engine: ENGINE, native: "n-1" }]);
    expect(seen.areAllRefused).toBe(true);
  }),
);

it.live(
  "goes on with what else a session was told where one part cannot be read, and never says that this is all",
  () =>
    Effect.gen(function* () {
      const seen = yield* Effect.provideContext(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const store = yield* ContextStore;
          const id = yield* (yield* SessionStore).addAside(ENGINE);
          yield* store.tell(id, { told: [part("loft/a"), part("loft/b")], leftOut: [], gone: [] });
          const whole = (yield* store.shown(id, 0)).map((one) => one.id);
          yield* sql`UPDATE session_parts SET source = '{"kind": "nobody"}' WHERE session_id = ${id} AND id = 'loft/a'`;
          const told = (yield* store.toldFrom(id, 0)).map((one) => one.id);
          const shown = yield* Effect.exit(store.shown(id, 0));
          // Told again, it is as it was.
          yield* store.tell(id, { told: [part("loft/a"), part("loft/b")], leftOut: [], gone: [] });
          return {
            whole,
            told,
            isShown: Exit.isSuccess(shown),
            after: (yield* store.toldFrom(id, 0)).map((one) => one.id),
          };
        }),
        database,
      );
      expect(seen).toEqual({
        whole: ["loft/a", "loft/b"],
        told: ["loft/b"],
        isShown: false,
        after: ["loft/a", "loft/b"],
      });
    }),
);

it.live("remembers a change of speed across sessions and clears it at normal speed", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.provideContext(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const branches = yield* makeBranchStore();
        const threadId = yield* threadRow(yield* SqlClient.SqlClient);
        yield* branches.add(threadId, undefined);
        const branchId = yield* Effect.fromNullishOr(yield* branches.current(threadId));
        const session = { threadId, branchId, engine: ENGINE, harness: null, told: 0, began: 0 };
        const first = yield* Effect.fromNullishOr(yield* store.add(session));
        yield* store.setChoice(first, { ...PLAIN, speed: "ultrafast" });
        const next = yield* Effect.fromNullishOr(yield* store.add(session));
        const before = yield* store.choice(next, null);
        yield* store.setChoice(next, { ...PLAIN, speed: "normal" });
        return { before, after: yield* store.choice(next, null) };
      }),
      database,
    );
    expect(seen.before?.speed).toBe("ultrafast");
    expect(seen.after?.model).toBe(PLAIN.model);
    expect(seen.after?.speed).toBeUndefined();
  }),
);
