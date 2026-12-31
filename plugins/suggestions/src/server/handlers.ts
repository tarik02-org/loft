import { chosenIn } from "@loft/domain/Profile";
import type { ThreadId } from "@loft/domain/Thread";
import { Models } from "@loft/plugin/server/Models";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import type { Ended } from "@loft/plugin/server/Threads";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { isOn, NEXT, TASK } from "../Suggestion.ts";
import { SuggestionRpcs } from "../SuggestionRpcs.ts";
import { isCheaperInside } from "./cheaperInside.ts";
import { ASIDE, INSTRUCTIONS, lastOf, problemIn, suggestionIn } from "./wording.ts";

/** So many are remembered. */
const REMEMBERED = 500;

/** What the app is answered. */
export const handlers = SuggestionRpcs.toLayer(
  Effect.gen(function* () {
    const models = yield* Models;
    const projects = yield* Projects;
    const threads = yield* Threads;

    const byAnother = Effect.fnUntraced(function* (threadId: ThreadId, ended: Ended) {
      const of = { threadId };
      if ((yield* models.small(of, TASK)) === undefined) {
        return "";
      }
      return (yield* models.ask({ of, task: TASK, instructions: INSTRUCTIONS, text: lastOf(ended), check: problemIn }))
        .answer;
    });
    /** Whether a person has said which model does it: then it is not that of the conversation. */
    const isSaid = Effect.fnUntraced(function* (threadId: ThreadId) {
      const { projectId } = yield* threads.get(threadId);
      return chosenIn(yield* projects.option(projectId, TASK.name)) !== undefined;
    });
    /** By what either costs. Where there is no small model, as with the plan of a person, only the conversation is left. */
    const isBetterInside = (threadId: ThreadId, ended: Parameters<typeof isCheaperInside>[0]) =>
      Effect.map(
        models.small({ threadId }, TASK),
        (small) => small === undefined || isCheaperInside(ended, small.facts.price),
      );
    const find = Effect.fnUntraced(
      function* (threadId: ThreadId, ended: Ended) {
        const { aside } = ended;
        const isInside =
          aside !== undefined && !(yield* isSaid(threadId)) && (yield* isBetterInside(threadId, { ...ended, aside }));
        const answer = yield* isInside
          ? aside.ask(ASIDE).pipe(
              Effect.tapError((error) =>
                Effect.logWarning("What comes next is asked anew, and not within the conversation", {
                  threadId,
                  error,
                }),
              ),
              Effect.catchTag("ModelFailed", () => byAnother(threadId, ended)),
            )
          : byAnother(threadId, ended);
        return suggestionIn(answer) ?? null;
      },
      Effect.tapError((error) => Effect.logInfo("Nobody has said what comes next in a thread", { error })),
      Effect.orElseSucceed(() => null),
    );
    const endOf = (threadId: ThreadId) => Effect.orElseSucceed(threads.ended(threadId), () => undefined);
    // However many pages ask, it is found once for each end of a thread. It is given up once none of them waits.
    const found = yield* Cache.make({
      capacity: REMEMBERED,
      lookup: Effect.fn("Suggestions.find")(function* ({ threadId, at }: { threadId: ThreadId; at: string }) {
        const ended = yield* endOf(threadId);
        return ended?.at === at ? yield* find(threadId, ended) : null;
      }),
    });
    const isWanted = (threadId: ThreadId) =>
      threads.get(threadId).pipe(
        Effect.flatMap(({ projectId }) =>
          Effect.all([projects.hasPlugin(projectId), Effect.map(projects.option(projectId, NEXT), isOn)]),
        ),
        Effect.map((all) => all.every(Boolean)),
        Effect.orElseSucceed(() => false),
      );

    return SuggestionRpcs.of({
      next: ({ threadId }) => {
        const goesOn = threads.begins.pipe(
          Stream.filter((id) => id === threadId),
          Stream.take(1),
          Stream.runDrain,
          Effect.as(null),
        );
        const next = Effect.gen(function* () {
          const ended = (yield* isWanted(threadId)) ? yield* endOf(threadId) : undefined;
          return ended === undefined ? null : yield* Cache.get(found, { threadId, at: ended.at });
        });
        return Effect.raceFirst(goesOn, next);
      },
    });
  }),
);
