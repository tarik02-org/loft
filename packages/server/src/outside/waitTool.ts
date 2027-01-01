import type { News } from "@loft/domain/Change";
import { mentionHref } from "@loft/domain/Mention";
import * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { History } from "../history/History.ts";
import { pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { canWake } from "../history/throttled.ts";
import { makeIsAtWork } from "../agent/atWork.ts";
import { Answer } from "../agent/waitForThreads.ts";
import type { Outsider } from "../auth/Auth.ts";
import { asTold, lastWordOf } from "../threads/lastWord.ts";
import { makeFinding } from "./naming.ts";
import { Outside } from "./Outside.ts";

/** Clients give up on a call after a minute, more or less. */
const USUAL_WAIT = 45;
const LONGEST_WAIT = 300;
const MOST_AWAITED = 50;

const Awaited = Schema.Struct({
  ...Answer.fields,
  /** `working` where it goes on after the wait, which may be as it waits for the person. */
  state: Schema.Literals([...Thread.ReportState.literals, "working"]),
});
const encodeAwaited = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Awaited)));

const isAbout = (ids: ReadonlySet<string>) => (news: ReadonlyArray<News>) =>
  news.some((one) => (typeof one === "string" ? one === "threads" : one.ids.some((id) => ids.has(id))));

const WAIT = Tool.describe({
  name: "wait_for_threads",
  description:
    "Waits until the agents of threads are done, as after `tell_thread`, `start_thread` or `start_project`, and answers with JSON: a list of `{ thread, title, state, text }` in the order asked for, with what each said last. `state` is done, blocked, failed or stopped, or `working` if it was not done in time: then ask again.",
  input: Schema.Struct({
    threads: Schema.Array(Schema.NonEmptyString)
      .check(Schema.isMinLength(1), Schema.isMaxLength(MOST_AWAITED))
      .annotate({ description: "Their links, `loft:thread/…`, or what those tools answered" }),
    seconds: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: LONGEST_WAIT })).annotate({
        description: `How long to wait at most, ${USUAL_WAIT} by default`,
      }),
    ),
  }),
  readOnly: true,
});

/** With which a program outside waits for what agents have to say. */
export const makeWaitTool = Effect.gen(function* () {
  const outside = yield* Outside;
  const inbox = yield* ThreadInbox;
  const history = yield* History;
  const isAtWork = yield* makeIsAtWork;
  const finding = yield* makeFinding;
  return (who: Outsider): Tool.Tool => {
    const { found, named } = finding(who);
    return WAIT(
      Effect.fnUntraced(function* ({ threads: names, seconds = USUAL_WAIT }) {
        const targets = yield* Effect.forEach(names, named);
        const lookAt = Effect.fnUntraced(function* ({ id, title }: Thread.Thread) {
          const link = mentionHref({ kind: "thread", id });
          const thread = yield* found(id);
          if (thread === undefined) {
            return { thread: link, title, state: "stopped" as const, text: "It is gone, or out of your reach." };
          }
          const about = { thread: link, title: thread.title };
          // What was just written may wait there, as a thread is woken only so often.
          const isWaiting = (yield* pending(inbox, id)).some(({ isHeld, message }) => !isHeld && canWake(message));
          if (isWaiting || (yield* isAtWork(thread))) {
            return { ...about, state: "working" as const, text: "" };
          }
          const items = yield* history.itemsAfter(id, 0);
          const { state, text } = lastWordOf(
            asTold(items, yield* outside.items(who, items)),
            thread.state === "failed",
          );
          return { ...about, state, text };
        });
        const look = Effect.forEach(targets, lookAt);
        const done = yield* outside.changes(who).pipe(
          Stream.filter(isAbout(new Set(targets.map(({ id }) => id)))),
          Stream.mapEffect(() => look),
          Stream.filter((all) => all.every(({ state }) => state !== "working")),
          Stream.runHead,
          Effect.timeoutOption(Duration.seconds(seconds)),
        );
        return encodeAwaited(Option.getOrUndefined(Option.flatten(done)) ?? (yield* look));
      }),
    );
  };
});
