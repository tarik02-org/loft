import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import type { BrowserId } from "../Browser.ts";

/** The same is not told again within that. A page asks for what it does not get over and over. */
const TOLD = Duration.toMillis(Duration.seconds(1));
/** How long is known what was wanted in vain. */
const FORGOTTEN = Duration.toMillis(Duration.minutes(15));

/** What pages wanted in vain, for who watches them and for agents. What has the same key is the same. */
export const makeMissed = Effect.fnUntraced(function* <One extends { readonly browserId: BrowserId }>(
  keyOf: (one: One) => string,
) {
  const news = yield* PubSub.unbounded<One>();
  const told = new Map<string, { readonly missed: One; readonly at: number }>();

  return {
    news: Stream.fromPubSub(news),
    since: (id: BrowserId, since: number) =>
      [...told.values()].flatMap(({ missed: one, at }) => (one.browserId === id && at >= since ? [one] : [])),
    /** Tells that it goes now, if it was told that it does not. */
    over: Effect.fnUntraced(function* (one: One) {
      if (told.delete(keyOf(one))) {
        yield* PubSub.publish(news, one);
      }
    }),
    tell: Effect.fnUntraced(function* (one: One) {
      const key = keyOf(one);
      const now = yield* Clock.currentTimeMillis;
      if (now - (told.get(key)?.at ?? 0) > TOLD) {
        for (const [old, { at }] of told) {
          if (now - at > FORGOTTEN) {
            told.delete(old);
          }
        }
        told.set(key, { missed: one, at: now });
        yield* PubSub.publish(news, one);
      }
    }),
  };
});
