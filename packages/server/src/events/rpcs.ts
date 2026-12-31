import { SubscriptionRpcs } from "@loft/domain/SubscriptionRpcs";
import * as Effect from "effect/Effect";

import { Caller, partyOf } from "../auth/Auth.ts";
import { once } from "@loft/database/once";
import { SignedIn } from "../http/SignedIn.ts";
import { Subscriptions } from "./Subscriptions.ts";

export const subscriptionRpcs = SubscriptionRpcs.middleware(SignedIn).toLayer(
  Effect.gen(function* () {
    const store = yield* Subscriptions;
    return SubscriptionRpcs.of({
      "subscriptions.list": () => store.list,
      "subscriptions.sources": ({ threadId }) => store.sources(threadId),
      "subscriptions.subscribe": ({ threadId, newId, ...wanted }) =>
        Effect.flatMap(Caller, ({ identity }) =>
          once(
            newId,
            (id) => Effect.map(store.list, (all) => all.find((one) => one.id === id)),
            store.subscribe(threadId, wanted, undefined, newId, partyOf(identity)),
          ),
        ),
      "subscriptions.end": ({ subscriptionId }) => Effect.asVoid(store.end(subscriptionId, "person")),
    });
  }),
);
