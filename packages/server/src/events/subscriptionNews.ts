import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";

import { ThreadEvents } from "../threads/ThreadEvents.ts";

/** What those who look after subscriptions tell each other. */
export const makeSubscriptionNews = Effect.fn("makeSubscriptionNews")(function* () {
  const events = yield* ThreadEvents;
  const changed = yield* PubSub.sliding<void>(1);
  const noted = yield* PubSub.sliding<void>(1);
  const change = Effect.asVoid(PubSub.publish(changed, undefined));
  const announce = Effect.andThen(PubSub.publish(noted, undefined), events.publish({ _tag: "Subscriptions" }));
  return {
    /** Says that there are others to listen for, or fewer. */
    change,
    changes: PubSub.subscribe(changed),
    /** Says that something of one is not what it was, after that was written down. */
    announce,
    /**
     * Both, in this order: whoever listens for one that is over is ended by the second, and would not come to the first.
     * Then somebody who waits for a word of it would wait on.
     */
    changed: Effect.andThen(announce, change),
    notes: PubSub.subscribe(noted),
  };
});
export type SubscriptionNews = Effect.Success<ReturnType<typeof makeSubscriptionNews>>;
