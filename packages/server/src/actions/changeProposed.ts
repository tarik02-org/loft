import { uuid } from "@loft/database/Store";
import { atomically, query } from "@loft/database/statements";
import { Rejected } from "@loft/domain/error";
import type { Holding } from "@loft/domain/Policy";
import { placeWanted, problemWithAnswer } from "@loft/domain/Request";
import type { Answer, RequestId } from "@loft/domain/Request";
import { saysAlready } from "@loft/domain/settingValues";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as SqlClient from "effect/sql/SqlClient";

import { Requests } from "../access/Requests.ts";
import { changeSettings } from "../catalog/changeSettings.ts";
import { isAsShown, makeSettingsAt, placeIn, whyNotIn } from "../starting/settingsAt.ts";

const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

const settingsOf = (at: Holding) => {
  switch (at._tag) {
    case "Everywhere":
      return ["global_settings"] as const;
    case "Zone":
      return ["zones", at.zoneId] as const;
    case "Project":
      return ["projects", at.projectId] as const;
  }
};

/** One after another, so that of two presses at once the second finds what the first has done. */
const locked = Effect.fnUntraced(function* (id: RequestId) {
  const sql = yield* SqlClient.SqlClient;
  const requests = yield* Requests;
  yield* query(sql`SELECT id FROM requests WHERE id = ${uuid(id)} FOR UPDATE`);
  return yield* requests.get(id);
});

/**
 * Makes the change that an agent has proposed, in the place that the person chose: just as its card had it, or not at all
 * where anything there is not as the card had it any more. Only for who is signed in.
 */
export const changeProposed = Effect.fn("changeProposed")(function* (
  id: RequestId,
  answer: Extract<Answer, { readonly _tag: "Changed" }>,
) {
  const requests = yield* Requests;
  const { ask, answer: before } = yield* locked(id);
  const shown = ask._tag === "Change" ? placeWanted(ask, answer.at) : undefined;
  const problem = problemWithAnswer(ask, answer);
  if (ask._tag !== "Change" || shown === undefined || problem !== undefined) {
    return yield* invalid(problem ?? "It can't be changed there");
  }
  if (before !== null) {
    return Equal.equals(before, { _tag: "Changed", at: answer.at })
      ? undefined
      : yield* new Rejected({ reason: { _tag: "Answered" }, detail: "This was already answered" });
  }

  const { of } = ask;
  const settings = yield* makeSettingsAt();
  // What counts there is read once its row is locked, or a change that it waits for would be written over.
  const isMade = yield* changeSettings(settingsOf(shown.at), () =>
    Effect.gen(function* () {
      const layers = yield* settings.layers(shown.at);
      const named = yield* settings.named(layers);
      const isStill =
        isAsShown(shown, placeIn(shown, of, layers, named)) && whyNotIn(shown, of, layers, named) === undefined;
      return isStill ? of.change : undefined;
    }).pipe(Effect.catchTag("NotFound", () => Effect.undefined)),
  );
  return yield* requests.conclude(id, { _tag: isMade ? "Changed" : "Outdated", at: shown.at });
}, atomically);

/** Has the place say again what it said before that change, if it still says what was changed. */
export const undoProposed = Effect.fn("undoProposed")(function* (id: RequestId) {
  const requests = yield* Requests;
  const { ask, answer } = yield* locked(id);
  const shown = ask._tag === "Change" && answer?._tag === "Changed" ? placeWanted(ask, answer.at) : undefined;
  if (ask._tag !== "Change" || answer?._tag !== "Changed" || shown === undefined) {
    return yield* invalid("Nothing was changed by this");
  }
  if (answer.isUndone) {
    return undefined;
  }
  const isBack = yield* changeSettings(settingsOf(shown.at), (own) =>
    Effect.succeed(saysAlready(own, ask.of.change) ? shown.before : undefined),
  );
  return isBack
    ? yield* requests.conclude(id, { ...answer, isUndone: true })
    : yield* invalid("It has been changed since, so it stays as it is");
}, atomically);
