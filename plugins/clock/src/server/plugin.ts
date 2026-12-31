import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Told } from "@loft/plugin/server/Told";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { passed } from "./passed.ts";

export const clockPlugin = ServerPlugin.make({
  id: "clock",
  name: "Clock",
  description: "After more than an hour of quiet, tells an agent how long it was, and what day and time it is.",
  layer: Told.add({
    id: "passed",
    title: "Time",
    when: "changes",
    tellSince: Effect.fnUntraced(function* ({ lastSaid }) {
      const now = yield* Clock.currentTimeMillis;
      // Nobody has said to Loft where the person is.
      const text = passed(yield* lastSaid, now, DateTime.zoneMakeLocal());
      return text === undefined ? null : { text, known: now };
    }),
  }),
});

export default clockPlugin;
