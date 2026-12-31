import { ask } from "@loft/database/Store";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { SentStore } from "../src/server/SentStore.ts";

/** What a store of what agents have sent promises, wherever it keeps that. */
export const sentStoreContract = <E>(where: Layer.Layer<SentStore, E>) => {
  layer(where, { excludeTestServices: true })("a store of what agents have sent", (it) => {
    it.effect("knows a message by its place and time, and before that only which may be one that is on its way", () =>
      Effect.gen(function* () {
        const store = yield* SentStore;
        const to = { teamId: `T${crypto.randomUUID()}`, channel: "C0TIDE" };
        const now = Math.floor(Date.now() / 1000);
        const [one, other, longAgo] = [`${now}.000100`, `${now}.000200`, `${now - 600}.000100`];
        const times = [one, other, longAgo];
        const among = (place = to) => ask(store.among(place, times));
        const nothing = { sent: new Set(), onItsWay: new Set() };
        expect(yield* among()).toEqual(nothing);

        const id = yield* ask(store.begin(to));
        expect(yield* among()).toEqual({ sent: new Set(), onItsWay: new Set([one, other]) });
        expect(yield* among({ ...to, channel: "C0CRANE" })).toEqual(nothing);

        yield* ask(store.done(id, other));
        expect(yield* among()).toEqual({ sent: new Set([other]), onItsWay: new Set() });
        expect(yield* among({ ...to, channel: "C0CRANE" })).toEqual(nothing);

        yield* ask(store.forget(yield* ask(store.begin(to))));
        expect(yield* among()).toEqual({ sent: new Set([other]), onItsWay: new Set() });
      }),
    );
  });
};
