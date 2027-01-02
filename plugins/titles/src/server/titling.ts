import { Rejected } from "@loft/domain/error";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { Models } from "@loft/plugin/server/Models";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import type { Said } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Stream from "effect/Stream";

import { TASK, TOLD } from "../Titles.ts";
import { instructionsWith, problemIn, textOf, titleIn } from "./wording.ts";

/** So many of the last messages are looked at. Few of them fit. */
const LAST = 20;

export const makeTitling = Effect.fn("makeTitling")(function* () {
  const models = yield* Models;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const going = yield* FiberMap.make<ThreadId>();

  const find = Effect.fnUntraced(function* ({ id, projectId }: Thread, said: Said) {
    const instructions = instructionsWith(yield* projects.option(projectId, TOLD));
    const { answer } = yield* models.ask({
      of: { threadId: id },
      task: TASK,
      instructions,
      text: textOf(said),
      check: problemIn,
    });
    return titleIn(answer) ?? answer;
  });
  const modelFor = (id: ThreadId) => models.small({ threadId: id }, TASK);

  /** For one that has just begun, by its first message, unless somebody has called it something. */
  const entitle = Effect.fn("Titles.entitle", { root: true })(
    function* (id: ThreadId) {
      const thread = yield* threads.get(id);
      if (thread.parent !== null || !(yield* projects.hasPlugin(thread.projectId))) {
        return;
      }
      const said = yield* threads.said(id, 0);
      const model = yield* modelFor(id);
      if (said === undefined || said.line !== thread.title || model === undefined) {
        return;
      }
      yield* threads.retitle(id, { was: thread.title, is: yield* find(thread, said) });
    },
    Effect.ignore({ log: "Warn", message: "A thread got no better title" }),
  );
  yield* threads.begun.pipe(
    // One that is told of again has got another model, or the first message once more.
    Stream.runForEach((id) => FiberMap.run(going, id, entitle(id))),
    Effect.forkScoped({ startImmediately: true }),
  );

  return {
    /** Because the person wants another one, whoever gave it this one. */
    regenerate: Effect.fn("Titles.regenerate")(function* (id: ThreadId) {
      const thread = yield* threads.get(id);
      const said = yield* threads.said(id, LAST);
      if (said === undefined) {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "This thread has no messages yet" });
      }
      const model = yield* modelFor(id);
      if (model === undefined) {
        return yield* new Rejected({ reason: { _tag: "Unavailable" }, detail: "No small model is available" });
      }
      const found = yield* find(thread, said).pipe(
        Effect.catchTag(
          "ModelFailed",
          ({ detail }) =>
            new Rejected({ reason: { _tag: "Unavailable" }, detail: `${model.name} didn't respond: ${detail}` }),
        ),
      );
      return { was: thread.title, is: yield* threads.retitle(id, { was: thread.title, is: found }) };
    }),
    retitle: threads.retitle,
  };
});
