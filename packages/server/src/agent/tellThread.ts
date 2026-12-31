import * as Tool from "@loft/engine/Tool";
import type { NotFound, Rejected } from "@loft/domain/error";
import { parseMentionHref, renderMention } from "@loft/domain/Mention";
import * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import type { Intended } from "../access/Access.ts";
import { Projects } from "../projects/Projects.ts";
import { scriptOf } from "../scripts/scriptCalls.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import type { Lowering } from "../threads/Ceilings.ts";
import { alongOf } from "../threads/Forwards.ts";
import type { HandedOn } from "../threads/Forwards.ts";
import { Threads } from "../threads/Threads.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";
import { makeReadable } from "../threads/readable.ts";
import { Files, Forward, makeHandingOn, shownWith } from "./handingOn.ts";
import { Started, startedOf } from "./starts.ts";
import { APART, makeWhenRead } from "./whenRead.ts";

export const gone = Tool.failed("There is no such thread, or it is in a zone you cannot reach.");

const refusedBy = (error: NotFound | Rejected) => (error._tag === "NotFound" ? gone : Tool.toFailure(error));

/** The thread that an agent names: by its link, or by the bare ID that it was given for a subagent. */
export const threadNamed = (name: string): Thread.ThreadId | undefined => {
  const target = parseMentionHref(name.trim());
  if (target === undefined) {
    return name.includes(":") ? undefined : Thread.ThreadId.make(name.trim());
  }
  return target.plugin === undefined && target.kind === "thread" ? Thread.ThreadId.make(target.id) : undefined;
};

/** Why it is not sent: the person has chosen that level by hand, and nobody but them lowers it without a word. */
const lowersIt = ({ from, to }: Lowering) =>
  Tool.failed(
    `Nothing was sent. The person has set that thread to “${from}” by hand, and with a message of yours its agent would go no further than “${to.join("” and “")}”, as you do. If that is enough for what you want there, send it again with \`force: true\`. If not, use \`keep_level: true\`: its level stays, once that is allowed.`,
  );

/** With when its agent reads it, where that is known. */
export const sentTo = ({ id, title }: Pick<Thread.Thread, "id" | "title">, read?: string): string =>
  `Sent to ${renderMention({ kind: "thread", id, label: title })}${read === undefined ? "" : `. ${read}`}`;

/** Lets an agent write to the agent of any thread that it may read. */
export const makeTellThread = Effect.fn("makeTellThread")(function* ({
  id: threadId,
  projectId,
}: Pick<Thread.Thread, "id" | "projectId">) {
  const access = yield* Access;
  const projects = yield* Projects;
  const readable = yield* makeReadable(projectId);
  const handing = yield* makeHandingOn({ id: threadId, projectId });
  const threads = yield* Threads;
  const { wake } = yield* ThreadWakes;
  const events = yield* ThreadEvents;
  const ceilings = yield* Ceilings;
  const whenRead = yield* makeWhenRead;
  const reads = (...of: Parameters<typeof whenRead.before>) =>
    whenRead.before(...of).pipe(Effect.catchTag("NotFound", () => Effect.fail(gone)));

  return Tool.own({
    name: "tell_thread",
    rareFor: "other threads and projects",
    description: [
      "Write to the agent of another thread: more to do, a correction while it works, a question, or news that it needs. It knows nothing of this conversation. The person sees the message in both.",
      "Its answer comes as a message once it is done: do not poll. To only see how it stands or what was said there, `read_mention` is enough.",
    ].join(" "),
    input: Schema.Struct({
      thread: Schema.String.annotate({ description: "Its link, or the ID of your subagent" }),
      message: Schema.NonEmptyString,
      forward: Forward,
      files: Files,
      wait: Schema.optionalKey(
        Schema.Boolean.annotate({
          description: "With `false` its answer does not come to you, unless it is a subagent of yours",
        }),
      ),
      force: Schema.optionalKey(
        Schema.Boolean.annotate({
          description: "Only once you were told to: send it though its agent goes no further than you with it",
        }),
      ),
      keep_level: Schema.optionalKey(
        Schema.Boolean.annotate({
          description: "Its agent goes as far as the level of its thread, where you may not: this is asked first",
        }),
      ),
    }),
    output: Started,
    // A message is found by the call, so a call that runs again sends no second one.
    resumable: true,
    run: Effect.fnUntraced(function* (
      { thread: name, message, forward, files, wait: isAwaited = true, force = false, keep_level: keepsLevel = false },
      call,
    ) {
      const { callId } = call;
      const script = scriptOf(call);
      const asker = { threadId, callId };
      const id = threadNamed(name);
      const target = id === undefined ? undefined : yield* readable.thread(id, asker, "act");
      if (target === undefined) {
        return yield* gone;
      }
      if (target.id === threadId) {
        return yield* Tool.failed("That is this conversation itself.");
      }
      if (force && keepsLevel) {
        return yield* Tool.failed("Give either `force` or `keep_level`.");
      }
      const lowering = yield* ceilings.lowers(asker, target);
      if (lowering !== undefined && target.levelChosenAt !== undefined && !force && !keepsLevel) {
        return yield* lowersIt(lowering);
      }
      const looked = yield* handing.look({ forward, files }, asker);
      const isToldOf = (yield* ceilings.of(asker)) === undefined;
      const sent = (read: string, handed: HandedOn | undefined) => ({
        value: startedOf(target.id),
        text: sentTo(target, read),
        ...alongOf(handed),
      });
      const { name: project } = yield* Effect.orDie(projects.get(target.projectId));
      const isFurther = keepsLevel && lowering !== undefined;
      const telling: Intended = {
        kind: "thread.tell",
        target: project,
        detail: `${target.title}\n\n${shownWith(message, looked)}`,
        ...(isFurther
          ? {
              isFurther: true,
              doubt: `Its agent then works with “${lowering.from}”, and the one that writes has only “${lowering.to.join("” and “")}”.`,
            }
          : {}),
      };
      if (target.parent?.threadId === threadId) {
        yield* isFurther ? access.check(asker, telling) : Effect.void;
        const read = yield* reads(target, { by: "itsAgent", isToldOf });
        // It was sent before a restart, and nobody needs copies for it once more.
        const handed = (yield* threads.wasSent(target.id, callId))
          ? undefined
          : yield* handing.take({ forward, files }, asker);
        yield* threads
          .enqueue(target.id, {
            source: "agent",
            text: message,
            handed,
            sender: asker,
            key: callId,
            script,
            keepsLevel: isFurther,
          })
          .pipe(Effect.mapError(refusedBy));
        yield* wake(target.id);
        return sent(read, handed);
      }
      yield* access.check(asker, telling);
      // The person may have taken days to allow it: it may be out of reach since, or gone.
      const now = yield* readable.thread(target.id, asker, "act");
      if (now === undefined) {
        return yield* gone;
      }
      const since = lowering === undefined && !force ? yield* ceilings.lowers(asker, now) : undefined;
      if (since !== undefined && now.levelChosenAt !== undefined) {
        return yield* lowersIt(since);
      }
      const read = yield* reads(now, { by: "agent", isToldOf });
      const key = `tell:${threadId}:${callId}`;
      const handed = (yield* threads.wasSent(target.id, key))
        ? undefined
        : yield* handing.take({ forward, files }, asker);
      yield* threads
        .tell(target.id, {
          by: { ...asker, isAwaited },
          text: message,
          handed,
          key,
          script,
          keepsLevel: isFurther,
        })
        .pipe(Effect.mapError(refusedBy));
      // For the turn that goes on there. If there is none, it is woken as soon as that may be.
      yield* wake(target.id);
      yield* events.publish({ _tag: "Wakes" });
      const isApart = yield* whenRead.isApart(target.id, (one) => one._tag === "User" && one.by?.threadId === threadId);
      return sent(isApart ? APART : read, handed);
    }),
  });
});
