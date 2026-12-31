// @module-tag database
import { EngineId } from "@loft/domain/Engine";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Engines } from "../src/engines/Engines.ts";
import { environment, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { linesIn, make, untilMade } from "./support/plain.ts";

const PI = EngineId.make("pi");

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("knows that an engine is at work for as long as an agent of it waits for a call, and no longer", () =>
    Effect.gen(function* () {
      const { atWork } = yield* Engines;
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      const rests = atWork(PI).pipe(waitUntil("the engine to rest", (count) => count === 0));
      yield* rests;
      yield* start(id, `$ echo on >> ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}`);
      yield* linesIn(`${env.cwd}/log`, 1);
      expect(yield* atWork(PI)).toBe(1);
      yield* make(`${env.cwd}/go`);
      yield* rests;
    }),
  );
});
