import { PluginTopic } from "@loft/domain/Change";
import type { Change, News } from "@loft/domain/Change";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { Changes } from "../../src/changes/Changes.ts";
import { CHANNEL } from "../../src/changes/watchedTables.ts";

const BEGIN = PluginTopic.make("test/begin");
const END = PluginTopic.make("test/end");
/** Seconds after a thread has ended, a person is told of it: that is of what was before, whenever it comes. */
const NOT_OF_IT: ReadonlySet<string> = new Set([BEGIN, END, "notifications"]);

/**
 * What is told while something is done. The first piece has all topics, for what was before. The database tells in the
 * order in which it was written to, so between two marks of the test's own is all that was told, and nothing else.
 */
export const toldBy = Effect.fnUntraced(function* <A, E, R>(change: Effect.Effect<A, E, R>) {
  const sql = yield* SqlClient.SqlClient;
  const mark = (topic: Change) => sql`SELECT pg_notify(${CHANNEL}, ${topic})`;
  const pieces: Array<ReadonlyArray<News>> = [];
  const [begun, ended] = [yield* Latch.make(), yield* Latch.make()];
  const listening = yield* (yield* Changes).topics.pipe(
    Stream.runForEach((topics) => {
      pieces.push(topics);
      return Effect.andThen(
        topics.includes(BEGIN) ? begun.open : Effect.void,
        topics.includes(END) ? ended.open : Effect.void,
      );
    }),
    Effect.forkChild,
  );
  // A server that has just started may not listen to the database yet, and then nobody hears it.
  yield* Effect.raceFirst(begun.await, Effect.repeat(mark(BEGIN), Schedule.spaced("50 millis")));
  const before = pieces.length;
  yield* change;
  yield* mark(END);
  yield* ended.await;
  yield* Fiber.interrupt(listening);
  const heard = new Set(
    pieces
      .slice(before)
      .flat()
      .flatMap((news) => (typeof news === "string" ? [news] : news.ids.map((id) => `${news.topic} ${id}`))),
  );
  return {
    first: pieces[0],
    changes: pieces.slice(before).flat(),
    heard: [...heard].filter((topic) => !NOT_OF_IT.has(topic)).toSorted(),
  };
});
