// @module-tag database
import { renderMention } from "@loft/domain/Mention";
import type { SeenVitals } from "@loft/domain/Vitals";
import { waitFor } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { EnvironmentVitals } from "../src/vitals/EnvironmentVitals.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";

/** Looks on until this one was measured. */
const measured = Effect.fnUntraced(function* (id: string) {
  const { follow } = yield* EnvironmentVitals;
  const found = yield* follow.pipe(
    Stream.flatMap((all) => Stream.fromIterable(all)),
    Stream.filter((one: SeenVitals) => one.of === id),
    Stream.runHead,
    waitFor("how it does"),
  );
  return Option.getOrThrow(found);
});

// How it is measured is in `vitals.test.ts`.

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells an agent in a line how an environment does that is linked to", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      yield* measured(env.id);
      const link = renderMention({ kind: "environment", id: env.id, label: env.name });
      const read = resultOf(yield* say(id, call("read_mention", { link })));
      expect(read?.text).toMatch(/processor \d+% of \d+ threads in use.*; memory .+ GB used; disk of ~ .+ free of .+/);
    }),
  );
});
