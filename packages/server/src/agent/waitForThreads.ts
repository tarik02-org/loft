import { ask } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import * as Tool from "@loft/engine/Tool";
import type { News } from "@loft/domain/Change";
import { mentionHref, mentionsIn, parseMentionHref } from "@loft/domain/Mention";
import { inLine, setOff } from "@loft/domain/setOff";
import * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { pathsOf } from "../files/attachmentPaths.ts";
import { Attachments } from "../files/Attachments.ts";
import { History } from "../history/History.ts";
import { quotingSetOff } from "../history/render/citations.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { scriptOf } from "../scripts/scriptCalls.ts";
import { lastAnswer } from "../threads/lastWord.ts";
import { makeReadable } from "../threads/readable.ts";
import { makeFamilyRead } from "./familyAccess.ts";
import type { Asker } from "../threads/readable.ts";
import { Threads } from "../threads/Threads.ts";
import { makeIsAtWork } from "./atWork.ts";
import { Started } from "./starts.ts";

export const MOST_AWAITED = 50;

/** What a thread has said, for who waited for it. */
export const Answer = Schema.Struct({
  thread: Schema.String,
  title: Schema.String,
  state: Thread.ReportState,
  text: Schema.String,
});

/** An ID alone, or behind the words that `delegate` answers with. */
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

export const waitForAnswers = <A, E>(
  topics: Stream.Stream<ReadonlyArray<News>>,
  ids: ReadonlySet<Thread.ThreadId>,
  look: Effect.Effect<A, E>,
  ready: (answers: A) => boolean,
) =>
  topics.pipe(
    Stream.filter((news) =>
      news.some((one) =>
        typeof one === "string" ? one === "threads" : one.topic === "threads" && one.ids.some((id) => ids.has(id)),
      ),
    ),
    Stream.mapEffect(() => look),
    Stream.filter(ready),
    Stream.runHead,
  );

/** Lets a script of an agent wait for what other threads say. It is only for scripts: an agent is told in messages. */
export const makeWaitForThreads = Effect.fn("makeWaitForThreads")(function* ({
  id: threadId,
  projectId,
}: Pick<Thread.Thread, "id" | "projectId">) {
  const { topics } = yield* Changes;
  const readable = yield* makeReadable(projectId);
  const threads = yield* Threads;
  const authorize = yield* makeFamilyRead();
  const projects = yield* Projects;
  const threadStore = yield* ThreadStore;
  const history = yield* History;
  const files = yield* Attachments;
  const isAtWork = yield* makeIsAtWork();

  /** What a call answered that started it is enough of a name. */
  const named = Effect.fnUntraced(function* (name: string, call: Asker) {
    const target =
      parseMentionHref(name.trim()) ?? mentionsIn(name)[0] ?? parseMentionHref(/loft:\S+/.exec(name)?.[0] ?? "");
    const linked = target?.plugin === undefined ? target : undefined;
    const id =
      linked?.kind === "project"
        ? (yield* ask(threadStore.startedBy(threadId))).find((one) => one.projectId === linked.id)?.id
        : linked?.kind === "thread"
          ? linked.id
          : ID.exec(name)?.[0];
    const thread = id === undefined ? undefined : yield* readable.thread(Thread.ThreadId.make(id), call);
    if (thread === undefined) {
      return yield* Tool.failed(`There is no thread ${name}, or it is in a zone you cannot reach.`);
    }
    if (thread.id === threadId) {
      return yield* Tool.failed("A script cannot wait for its own conversation.");
    }
    return thread;
  });

  /** With all that it quotes and hands on: a script gets nothing beside the text. */
  const textOf = Effect.fnUntraced(function* ({
    text,
    citations = [],
    captures = [],
    attachments = [],
  }: Pick<Thread.ReportItem, "attachments" | "captures" | "citations" | "text">) {
    const paths = attachments.length === 0 ? new Map() : pathsOf(yield* files.list(projectId));
    return [
      ...(citations.length === 0 ? [text] : quotingSetOff(text, citations)),
      ...captures.map((one) => `[a capture: ${inLine(one.title)}]\n${setOff(one.text)}`),
      ...attachments.map(({ id, name }) => `[a file: ${inLine(paths.get(id) ?? name)}]`),
    ].join("\n\n");
  });
  /** Its files stay in its own project: they are named, and `forward` brings them. */
  const lastWord = Effect.fnUntraced(function* (thread: Thread.Thread, call: Asker) {
    const { id, title } = thread;
    const { state, text, handed } = yield* lastAnswer(history, thread, (items) => readable.items(items, id, call));
    const { citations = [], captures = [], attachments = [] } = handed ?? {};
    const quoted = citations.map((one) => Object.assign({}, one, { thread: one.thread ?? title }));
    return { state, text: yield* textOf({ text, citations: quoted, captures, attachments }) };
  });

  const inReach = Effect.fnUntraced(function* (id: Thread.ThreadId, call: Asker) {
    if ((yield* ask(threadStore.meta(threadId)))?.projectId !== projectId) {
      return yield* Tool.failed("This thread moved while you waited. Ask again.");
    }
    const thread = yield* readable.thread(id, call);
    if (thread === undefined) {
      return yield* Tool.failed("There is no such thread, or it is in a zone you cannot reach.");
    }
    return thread;
  });

  const answerFor = Effect.fnUntraced(function* (script: CallId, thread: Thread.Thread, mode: "look" | "take") {
    const found = yield* threads.answerFor(script, threadId, thread, mode);
    if (found === "restricted") {
      return yield* Tool.failed("This answer would change the limits of the turn. End your turn instead.");
    }
    return found;
  });

  return Tool.own({
    name: "wait_for_threads",
    description:
      "Only in a script: waits until other threads have answered what was asked of them, or are done, and answers with what each said, in the order asked for. It takes as long as it takes, also over a restart.",
    input: Schema.Struct({
      threads: Schema.Array(Schema.Union([Started, Schema.NonEmptyString]))
        .check(Schema.isMinLength(1), Schema.isMaxLength(MOST_AWAITED))
        .annotate({
          description:
            "What `delegate`, `start_thread`, `start_project` or `tell_thread` answered, or links, `loft:thread/…`",
        }),
    }),
    output: Schema.Array(Answer),
    resumable: true,
    readOnly: true,
    run: Effect.fnUntraced(function* ({ threads: given }, call) {
      const script = scriptOf(call);
      if (script === undefined) {
        return yield* Tool.failed("This is for scripts. You get answers as messages: end your turn.");
      }
      const asker = { threadId, callId: call.callId };
      const targets = yield* Effect.forEach(given, (one) => named(typeof one === "string" ? one : one.thread, asker));
      const ready = new Set<Thread.ThreadId>();
      const unbound = new Set<Thread.ThreadId>();
      const look = Effect.gen(function* () {
        for (const { id } of targets) {
          if (ready.has(id)) {
            continue;
          }
          const thread = yield* inReach(id, asker);
          const answer = yield* answerFor(script, thread, "look");
          if (answer === "open" || answer?.state === "waiting") {
            continue;
          }
          if (answer === undefined) {
            if (!unbound.has(id)) {
              yield* authorize(asker, thread);
              unbound.add(id);
            }
            if (yield* isAtWork(thread)) {
              continue;
            }
          }
          ready.add(id);
        }
        return targets.every(({ id }) => ready.has(id));
      });
      const ids = new Set([threadId, ...targets.map(({ id }) => id)]);
      yield* waitForAnswers(topics, ids, look, (done) => done).pipe(
        Effect.flatMap((done) => Effect.orDie(Effect.fromOption(done))),
      );

      // Ask outside the transaction. Recheck and take all answers together, or leave every one in the inbox.
      const recheck: Array<Effect.Effect<void, Tool.ToolFailure>> = [];
      for (const id of unbound) {
        yield* authorize(asker, yield* inReach(id, asker), recheck);
      }
      const take = Effect.fnUntraced(function* ({ id }: Thread.Thread) {
        const link = mentionHref({ kind: "thread", id });
        const latest = yield* inReach(id, asker);
        const found = yield* answerFor(script, latest, "take");
        if (found !== undefined && found !== "open" && found.state !== "waiting") {
          return { thread: link, title: found.title, state: found.state, text: yield* textOf(found) };
        }
        if (found !== undefined || !unbound.has(id) || (yield* isAtWork(latest))) {
          return yield* Tool.failed("The thread changed while you waited. Ask again.");
        }
        return { thread: link, title: latest.title, ...(yield* lastWord(latest, asker)) };
      });
      const all = yield* projects.withTree(Effect.andThen(Effect.all(recheck), Effect.forEach(targets, take)));
      return { value: all };
    }),
  });
});
