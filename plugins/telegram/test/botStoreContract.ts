import { credentialRefOf } from "@loft/domain/Credential";
import { ZoneId } from "@loft/domain/Zone";
import { HEARD_BY_TWO, heardByTwo } from "@loft/plugin-chat/testing/connectionRowsContract";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

import { BotId } from "../src/Bot.ts";
import { BotStore } from "../src/server/BotStore.ts";
import type { WrittenBot } from "../src/server/BotStore.ts";

/** What the table stands beside, wherever that is. */
export class BotGround extends Context.Service<
  BotGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    /** The same table, as another server has it. */
    readonly another: Effect.Effect<BotStore["Service"], never, Scope.Scope>;
  }
>()("telegram/test/BotGround") {}

const newId = () => crypto.randomUUID();

/** What a store of bots promises, wherever it keeps them. */
export const botStoreContract = <E>(where: Layer.Layer<BotStore | BotGround, E>) => {
  layer(where)("a store of bots", (it) => {
    const written = Effect.gen(function* () {
      const id = newId();
      const one: WrittenBot = {
        id: BotId.make(id),
        accountId: `account ${id}`,
        username: "loft_bot",
        name: "Loft",
        zoneId: yield* (yield* BotGround).zone,
        token: credentialRefOf("bot"),
        keptDays: 90,
        hearsMentions: false,
        version: null,
      };
      return one;
    });

    it.effect(
      "has what a person said of each, the oldest first, and the newer one in the place of the one before",
      () =>
        Effect.gen(function* () {
          const store = yield* BotStore;
          const [one, other] = [yield* written, yield* written];
          const first = yield* store.write(one);
          yield* store.write(other);
          yield* store.notHeard(one.id, { problem: "Taken back", needsPerson: true });
          const second = yield* store.write({ ...one, name: "Harbour", keptDays: null, version: 1 });
          yield* store.setAccount(one.id, { username: "harbour_bot", hearsMentions: true });
          const all = (yield* store.list).filter(({ id }) => id === one.id || id === other.id);
          const { version: _version, ...said } = one;
          expect(first).toEqual({ ...said, isHeard: false, problem: null, needsPerson: false, version: 1 });
          expect(second).toEqual({ ...first, name: "Harbour", keptDays: null, version: 2 });
          expect(all).toEqual([
            { ...second, username: "harbour_bot", hearsMentions: true },
            { ...first, ...other, version: 1 },
          ]);
        }),
    );

    it.effect("writes nothing where another one was first, or what it is of is gone", () =>
      Effect.gen(function* () {
        const store = yield* BotStore;
        const one = yield* written;
        yield* store.write(one);
        const refused = [
          yield* store.write({ ...(yield* written), accountId: one.accountId }),
          yield* store.write({ ...one, name: "late", version: 7 }),
          yield* store.write({ ...(yield* written), zoneId: ZoneId.make(newId()) }),
        ];
        yield* store.remove(one.id);
        refused.push(yield* store.write({ ...one, version: 1 }));
        expect(refused).toEqual([undefined, undefined, undefined, undefined]);
        expect((yield* store.list).filter(({ accountId }) => accountId === one.accountId)).toEqual([]);
      }),
    );

    it.effect("has one server at a time hear a bot, and says how it does", () =>
      Effect.gen(function* () {
        const store = yield* BotStore;
        const one = yield* written;
        yield* store.write(one);
        const other = yield* (yield* BotGround).another;
        expect(yield* heardByTwo([store, other], one.id)).toEqual(HEARD_BY_TWO);
      }),
    );
  });
};
