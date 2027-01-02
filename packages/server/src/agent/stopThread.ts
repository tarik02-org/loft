import * as Tool from "@loft/engine/Tool";
import { renderMention } from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { makeBeginOnce } from "./sending.ts";
import { Projects } from "../projects/Projects.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { makeReadable } from "../threads/readable.ts";
import { makeSendingWork } from "./sendingWork.ts";
import type { Subagents } from "./Subagents.ts";
import { gone, threadNamed } from "./tellThread.ts";

export const stoppedText = ({ id, title }: Pick<Thread.Thread, "id" | "title">, wasAtWork: boolean): string => {
  const label = renderMention({ kind: "thread", id, label: title });
  return wasAtWork ? `Stopped ${label}` : `${label} was not at work`;
};

/** Lets an agent stop that of any thread that it may read. */
export const makeStopThread = Effect.fn("makeStopThread")(function* (
  { id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">,
  { stopFor }: Pick<Subagents["Service"], "stopFor">,
) {
  const sending = yield* makeSendingWork();
  const beginOnce = yield* makeBeginOnce(threadId);
  const going = yield* GoingCalls;
  const projects = yield* Projects;
  const readable = yield* makeReadable(projectId);

  return Tool.own({
    name: "stop_thread",
    rareFor: "other threads and projects",
    description:
      "Stop the agent of another thread whose work is no longer needed. It does not answer you, and what it did stays. The person may have asked it for something else, so be sure of it.",
    input: Schema.Struct({
      thread: Schema.String.annotate({ description: "Its link, or the ID of your subagent" }),
    }),
    resumable: true,
    run: Effect.fnUntraced(function* ({ thread: name }, { callId }) {
      const id = threadNamed(name);
      const target = id === undefined ? undefined : yield* readable.thread(id, { threadId, callId }, "act");
      if (target === undefined) {
        return yield* gone;
      }
      if (target.id === threadId) {
        return yield* Tool.failed("That is this conversation itself. End your turn instead.");
      }
      const asker = { threadId, callId };
      const guard = yield* sending.allow(
        asker,
        projectId,
        Effect.gen(function* () {
          const now = yield* readable.thread(target.id, asker, "act");
          if (now === undefined || now.projectId !== target.projectId) {
            return yield* gone;
          }
          const project = yield* projects.get(now.projectId).pipe(Effect.catchTag("NotFound", () => Effect.fail(gone)));
          const { actions, placement } = yield* sending.across(projectId, project, { detail: `Stop ${now.title}` });
          actions.unshift({ kind: "thread.stop", target: project.name, detail: now.title });
          return actions.map((action) =>
            Object.assign({}, action, { thread: now.title || now.id, approvalScope: `${placement}:${target.id}` }),
          );
        }),
      );
      const isAtWork = target.state === "running" || target.queuedAt !== undefined || going.hasSome(target.id);
      yield* beginOnce(callId);
      yield* guard.verify;
      yield* stopFor(threadId, target);
      return stoppedText(target, isAtWork);
    }),
  });
});
