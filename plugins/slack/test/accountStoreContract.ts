import { credentialRefOf } from "@loft/domain/Credential";
import { ask } from "@loft/database/Store";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { AccountId } from "../src/Account.ts";
import { AccountStore } from "../src/server/AccountStore.ts";

const written = (more: object = {}) => {
  const of = crypto.randomUUID();
  return {
    name: `harbour-${of}`,
    teamId: `T${of}`,
    userId: "U0MIRA",
    team: "Harbour",
    url: "https://harbour.slack.com/",
    person: "mira",
    credential: credentialRefOf("slack-mira"),
    readsDirect: false,
    ...more,
  };
};

/** What a store of accounts promises, wherever it keeps them. */
export const accountStoreContract = <E>(where: Layer.Layer<AccountStore, E>) => {
  layer(where)("a store of accounts", (it) => {
    const known = Effect.fnUntraced(function* (id: AccountId) {
      return (yield* ask((yield* AccountStore).all)).find((one) => one.id === id);
    });

    it.effect("has one for each person in a workspace, who keeps the ID and the name as they are added again", () =>
      Effect.gen(function* () {
        const store = yield* AccountStore;
        const one = written();
        const first = yield* ask(store.add(one));
        const other = yield* ask(store.add({ ...one, userId: "U0ANNA", name: `${one.name}-2` }));
        const newer = {
          ...one,
          name: "another",
          person: "mira k",
          credential: credentialRefOf("newer"),
          readsDirect: true,
        };
        const again = yield* ask(store.add(newer));
        expect(again).toEqual(first);
        expect(other.id).not.toBe(first.id);
        expect(yield* known(first.id)).toEqual({ ...newer, ...first });
      }),
    );

    it.effect("changes what a person says of one, and says what the one was called that is gone", () =>
      Effect.gen(function* () {
        const store = yield* AccountStore;
        const [one, other] = [yield* ask(store.add(written())), yield* ask(store.add(written()))];
        yield* ask(store.rename(one.id, "work"));
        yield* ask(store.setReadsDirect(one.id, true));
        expect(yield* known(one.id)).toMatchObject({ name: "work", readsDirect: true });
        expect(yield* known(other.id)).toMatchObject({ name: other.name, readsDirect: false });
        expect(yield* ask(store.remove(one.id))).toBe("work");
        expect(yield* ask(store.remove(one.id))).toBeUndefined();
        expect(yield* ask(store.remove(AccountId.make("none")))).toBeUndefined();
        expect(yield* known(one.id)).toBeUndefined();
      }),
    );
  });
};
