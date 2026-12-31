import { credentialRefOf } from "@loft/domain/Credential";
import { ZoneId } from "@loft/domain/Zone";
import { HEARD_BY_TWO, heardByTwo } from "@loft/plugin-chat/testing/connectionRowsContract";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

import { WorkspaceStore } from "../src/server/WorkspaceStore.ts";
import type { WrittenWorkspace } from "../src/server/WorkspaceStore.ts";
import { WorkspaceId } from "../src/Workspace.ts";

/** What the table stands beside, wherever that is. */
export class WorkspaceGround extends Context.Service<
  WorkspaceGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    /** The same table, as another server has it. */
    readonly another: Effect.Effect<WorkspaceStore["Service"], never, Scope.Scope>;
  }
>()("slack/test/WorkspaceGround") {}

const SECRET = new TextEncoder().encode("sealed");
const NEWER = new TextEncoder().encode("sealed anew");
const newId = () => crypto.randomUUID();
/** Heard at an address. */
const webhook = (secret: Uint8Array | null) => ({ way: "webhook" as const, appToken: null, secret });

/** What a store of workspaces promises, wherever it keeps them. */
export const workspaceStoreContract = <E>(where: Layer.Layer<WorkspaceStore | WorkspaceGround, E>) => {
  layer(where)("a store of workspaces", (it) => {
    /** One that is heard over a socket. */
    const written = Effect.fnUntraced(function* (more: Partial<WrittenWorkspace> = {}) {
      const id = newId();
      const one: WrittenWorkspace = {
        id: WorkspaceId.make(id),
        teamId: `T${id}`,
        appId: "A0LOFT",
        name: "acme",
        url: "https://acme.slack.com/",
        zoneId: yield* (yield* WorkspaceGround).zone,
        way: "socket",
        botToken: credentialRefOf("bot"),
        appToken: credentialRefOf("app"),
        hookKey: newId(),
        secret: null,
        version: null,
        ...more,
      };
      return one;
    });

    it.effect(
      "has what a person said of each, the oldest first, and the newer one in the place of the one before",
      () =>
        Effect.gen(function* () {
          const store = yield* WorkspaceStore;
          const [one, other] = [yield* written(), yield* written(webhook(SECRET))];
          const first = yield* store.write(one);
          yield* store.write(other);
          yield* store.setTokenProblem(one.id, "Taken back");
          const problem = (yield* store.list).find(({ id }) => id === one.id)?.tokenProblem;
          const second = yield* store.write({ ...one, name: "acme & sons", version: 1 });
          const { secret: _secret, version: _version, ...said } = one;
          const plain = { isHeard: false, problem: null, needsPerson: false, tokenProblem: null };
          expect(first).toEqual({ ...said, ...plain, version: 1, createdAt: expect.any(Number) });
          expect(problem).toBe("Taken back");
          expect(second).toEqual({ ...first, name: "acme & sons", version: 2 });
          expect((yield* store.list).filter(({ id }) => id === one.id || id === other.id)).toMatchObject([
            { id: one.id, version: 2 },
            { id: other.id, version: 1 },
          ]);
        }),
    );

    it.effect("writes nothing where another one was first, or what it is of is gone", () =>
      Effect.gen(function* () {
        const store = yield* WorkspaceStore;
        const one = yield* written();
        yield* store.write(one);
        const refused = [
          yield* store.write({ ...(yield* written()), teamId: one.teamId }),
          yield* store.write({ ...(yield* written()), hookKey: one.hookKey }),
          yield* store.write({ ...one, name: "late", version: 7 }),
          yield* store.write({ ...(yield* written()), zoneId: ZoneId.make(newId()) }),
        ];
        yield* store.remove(one.id);
        refused.push(yield* store.write({ ...one, version: 1 }));
        expect(refused).toEqual([undefined, undefined, undefined, undefined, undefined]);
        expect((yield* store.list).filter(({ teamId }) => teamId === one.teamId)).toEqual([]);
      }),
    );

    it.effect(
      "finds one by its address only while it is heard there, and keeps its secret until there is a newer one",
      () =>
        Effect.gen(function* () {
          const store = yield* WorkspaceStore;
          const one = yield* written(webhook(SECRET));
          yield* store.write(one);
          const found = [(yield* store.at(one.hookKey))?.id, (yield* store.at(newId()))?.id, yield* store.at("no key")];
          yield* store.write({ ...one, secret: null, version: 1 });
          const kept = yield* store.secretOf(one.id);
          yield* store.write({ ...one, secret: NEWER, version: 2 });
          const newer = (yield* store.secrets).filter(({ name }) => name === one.id);
          yield* store.write({ ...one, way: "socket", appToken: credentialRefOf("app"), secret: null, version: 3 });
          expect(found).toEqual([one.id, undefined, undefined]);
          expect(kept).toEqual(SECRET);
          expect(newer).toEqual([{ name: one.id, sealed: NEWER }]);
          expect(yield* store.at(one.hookKey)).toBeUndefined();
          expect(yield* store.secretOf((yield* written()).id)).toBeUndefined();
        }),
    );

    it.effect("knows that requests come for as long as they are signed with the same secret", () =>
      Effect.gen(function* () {
        const store = yield* WorkspaceStore;
        const one = yield* written(webhook(SECRET));
        yield* store.write(one);
        yield* store.heard(one.id);
        const same = yield* store.write({ ...one, secret: null, version: 1 });
        const newer = yield* store.write({ ...one, secret: NEWER, version: 2 });
        expect([same?.isHeard, newer?.isHeard]).toEqual([true, false]);
      }),
    );

    it.effect("has one server at a time hear a socket, and says how it does", () =>
      Effect.gen(function* () {
        const store = yield* WorkspaceStore;
        const one = yield* written();
        yield* store.write(one);
        const other = yield* (yield* WorkspaceGround).another;
        expect(yield* heardByTwo([store, other], one.id)).toEqual(HEARD_BY_TWO);
      }),
    );
  });
};
