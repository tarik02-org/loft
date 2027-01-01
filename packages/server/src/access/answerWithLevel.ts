import { uuid } from "@loft/database/Store";
import { atomically, query } from "@loft/database/statements";
import { Rejected } from "@loft/domain/error";
import { BUILT_IN, linesWithRule, problemWithLevel } from "@loft/domain/Level";
import type { LevelChoice } from "@loft/domain/Level";
import type { Answer, RequestId } from "@loft/domain/Request";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as SqlClient from "effect/sql/SqlClient";

import { Catalog } from "../catalog/Catalog.ts";
import { Requests } from "./Requests.ts";

const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

export const answerWithLevel = Effect.fn("answerWithLevel")(function* (
  id: RequestId,
  answer: Answer,
  { source, things, copy, ...preferences }: LevelChoice,
) {
  const sql = yield* SqlClient.SqlClient;
  const requests = yield* Requests;
  const catalog = yield* Catalog;

  // An ordinary repeat of the same answer succeeds. It must not get to add another rule.
  yield* query(sql`SELECT id FROM requests WHERE id = ${uuid(id)} FOR UPDATE`);
  const request = yield* requests.get(id);
  if (request.answer !== null) {
    return yield* new Rejected({ reason: { _tag: "Answered" }, detail: "This was already answered" });
  }

  const { ask } = request;
  const asked = ask._tag === "Approval" || ask._tag === "Install" ? ask.asked : undefined;
  if (
    request.programs !== undefined ||
    (answer._tag !== "Approved" && answer._tag !== "Declined") ||
    answer.longer !== undefined ||
    answer.access !== undefined ||
    answer.approver !== undefined ||
    things.length === 0 ||
    asked?.chains === undefined ||
    !asked.steps.some((step) => Equal.equals(step, things))
  ) {
    return yield* invalid("This request does not offer that rule.");
  }

  const builtIn = BUILT_IN.find((level) => level.id === source.id);
  if (builtIn === undefined) {
    yield* query(sql`SELECT id FROM policies WHERE id = ${uuid(source.id)} AND is_level FOR UPDATE`);
  }
  const current = builtIn ?? (yield* catalog.levels).find((level) => level.id === source.id);
  if (current === undefined || current.replacedBy !== null || !Equal.equals(current, source)) {
    return yield* invalid("The level changed. Choose it again.");
  }

  const word = answer._tag === "Approved" ? "allow" : "never";
  const problem = problemWithLevel(current, things, word, asked.chains);
  if (problem !== undefined) {
    return yield* invalid(problem);
  }

  const lines = linesWithRule(current, things, word);
  if (builtIn !== undefined) {
    const name = copy?.trim();
    if (!name || BUILT_IN.some((level) => level.name === name)) {
      return yield* invalid("Name the new level.");
    }
    if (preferences.hideOriginal !== undefined && preferences.hideOriginal !== source.id) {
      return yield* invalid("Only the original level can be hidden.");
    }
    yield* catalog.createLevel({ name, lines, ...preferences });
  } else {
    if (copy !== undefined || preferences.hideOriginal !== undefined || preferences.makeDefault) {
      return yield* invalid("Only built-in levels need a copy.");
    }
    yield* catalog.updateLevel(current.id, { name: current.name, lines });
  }
  yield* requests.answer(id, answer);
}, atomically);
