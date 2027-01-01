import { Rejected } from "@loft/domain/error";
import { Asked, Asker } from "@loft/plugin/server/Asker";
import type { Standing } from "@loft/plugin/server/Standing";
import * as Effect from "effect/Effect";

import { ProblemRpcs } from "../ProblemRpcs.ts";
import { Problems } from "./Problems.ts";

/** With who asks. */
export const Answered = ProblemRpcs.middleware(Asked);

/** Agents take an answer for the person's word, so a script gives none. */
const mustBePerson = (standing: Standing) =>
  standing === null
    ? Effect.void
    : new Rejected({ reason: { _tag: "Invalid" }, detail: "Only a person can do this, signed in to Loft." });

const person = Effect.flatMap(Asker, ({ standing }) => mustBePerson(standing));

/** What the app is answered. */
export const handlers = Answered.toLayer(
  Effect.gen(function* () {
    const problems = yield* Problems;
    return Answered.of({
      list: () => problems.list,
      get: ({ problemId }) => problems.get(problemId),
      update: ({ problemId, ...change }) => Effect.andThen(person, problems.update(problemId, change)),
      comment: ({ problemId, text, ...request }) => Effect.andThen(person, problems.comment(problemId, text, request)),
      editComment: ({ problemId, commentId, text }) =>
        Effect.andThen(person, problems.editComment(problemId, commentId, text)),
      deleteComment: ({ problemId, commentId }) => Effect.andThen(person, problems.deleteComment(problemId, commentId)),
      deleteReport: ({ problemId, reportId }) => Effect.andThen(person, problems.deleteReport(problemId, reportId)),
      deleteProblem: ({ problemId }) => Effect.andThen(person, problems.deleteProblem(problemId)),
      answer: Effect.fnUntraced(function* ({ problemId, state, answer }) {
        yield* person;
        return yield* problems.answer(problemId, { state, answer });
      }),
      join: ({ problemId, into }) => problems.join(problemId, into),
      begin: Effect.fnUntraced(function* ({ newId, ...begun }) {
        const { standing } = yield* Asker;
        yield* mustBePerson(standing);
        return yield* problems.begin({ ...begun, standing, newId });
      }),
    });
  }),
);
