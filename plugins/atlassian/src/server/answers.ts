import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

export const refused = (detail: string) => new ForgeProblem({ reason: { _tag: "Refused" }, detail });

/** Names are taken as people write them. */
export const same = (one: string | null | undefined, other: string): boolean =>
  one?.trim().toLowerCase() === other.trim().toLowerCase();

/** What went wrong is not said in full: it would repeat what Jira answered. */
export const read =
  <From, To>(decode: (answer: From) => Effect.Effect<To, Schema.SchemaError>) =>
  <E, R>(effect: Effect.Effect<From, E, R>): Effect.Effect<To, E | ForgeProblem, R> =>
    Effect.flatMap(effect, (answer) =>
      Effect.catchTag(
        decode(answer),
        "SchemaError",
        () =>
          new ForgeProblem({
            reason: { _tag: "Unavailable" },
            detail: "Jira answered with something that Loft cannot read",
          }),
      ),
    );
