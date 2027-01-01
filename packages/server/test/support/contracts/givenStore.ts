import type { CredentialRef } from "@loft/domain/Credential";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import type { GivenQueries } from "../../../src/credentials/GivenCredentialsLive.ts";

/** Threads and credentials, wherever they are kept. */
export class GivenGround extends Context.Service<
  GivenGround,
  {
    /** One that works for another, or that the agent of another has started. */
    readonly thread: (from: { readonly parentId?: ThreadId; readonly startedBy?: ThreadId }) => Effect.Effect<ThreadId>;
    readonly credential: Effect.Effect<CredentialRef>;
  }
>()("@loft/server/test/GivenGround") {}

/** What a store of what was given to threads promises, of whichever kind it is. */
export const givenStoreContract = <E, R>(
  where: Layer.Layer<GivenGround | R, E>,
  given: Effect.Effect<GivenQueries, never, R>,
) => {
  layer(where)("a store of what threads were given", (it) => {
    it.effect("has it for the thread and all that is begun from it, and for no other", () =>
      Effect.gen(function* () {
        const [ground, store] = [yield* GivenGround, yield* given];
        const [ref, own] = [yield* ground.credential, yield* ground.credential];
        const [parent, beside] = [yield* ground.thread({}), yield* ground.thread({})];
        const child = yield* ground.thread({ parentId: parent });
        const started = yield* ground.thread({ startedBy: child });
        yield* store.add(parent, ref);
        yield* store.add(child, own);
        const here = (id: ThreadId) => Effect.map(store.here(id), (all) => [...all].toSorted());
        expect(yield* here(parent)).toEqual([ref]);
        expect(yield* here(child)).toEqual([ref, own].toSorted());
        expect(yield* here(started)).toEqual([ref, own].toSorted());
        expect(yield* here(beside)).toEqual([]);
        expect(yield* store.line(started)).toEqual(new Set([started, child, parent]));
      }),
    );

    it.effect("has each once, until it is taken from that thread", () =>
      Effect.gen(function* () {
        const [ground, store] = [yield* GivenGround, yield* given];
        const [ref, other] = [yield* ground.credential, yield* ground.credential];
        const [one, two] = [yield* ground.thread({}), yield* ground.thread({})];
        const grants = Effect.map(
          store.all,
          (all) => new Set(all.map(({ threadId, ref: givenRef }) => `${threadId} ${givenRef}`)),
        );
        yield* store.add(one, ref);
        yield* store.add(one, ref);
        yield* store.add(one, other);
        yield* store.add(two, ref);
        expect((yield* store.all).filter(({ threadId }) => threadId === one)).toHaveLength(2);
        const all = yield* grants;
        expect([`${one} ${ref}`, `${one} ${other}`, `${two} ${ref}`].filter((grant) => !all.has(grant))).toEqual([]);
        yield* store.remove(one, ref);
        expect([...(yield* store.here(one))]).toEqual([other]);
        expect([...(yield* store.here(two))]).toEqual([ref]);
      }),
    );
  });
};
