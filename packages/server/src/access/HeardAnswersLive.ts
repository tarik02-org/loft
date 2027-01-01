import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import type { Change } from "@loft/domain/Change";
import { Changes } from "../changes/Changes.ts";
import { Requests } from "./Requests.ts";

const WAITS_BY: ReadonlySet<Change> = new Set(["requests", "settings", "presets", "zones", "projects"]);

/**
 * Has what waits here for a person hear of an answer that another server on the same database was given, and of settings
 * that say for how long it waits.
 */
export const HeardAnswersLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const { topics } = yield* Changes;
    const { look } = yield* Requests;
    yield* topics.pipe(
      Stream.filter((told) => told.some((one) => WAITS_BY.has(typeof one === "string" ? one : one.topic))),
      Stream.runForEach(() => look),
      Effect.forkScoped,
    );
  }),
);
