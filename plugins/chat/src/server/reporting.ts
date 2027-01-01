import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import type { ProjectId } from "@loft/domain/Project";
import type { Request } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import type { NotFound, Rejected } from "@loft/domain/error";
import { isOffText } from "@loft/domain/TurnedOff";
import { Person } from "@loft/plugin/server/Person";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import type { Reported as ReportedWork } from "@loft/plugin/server/Work";
import { Work } from "@loft/plugin/server/Work";
import * as Excerpt from "@loft/utils/Excerpt";
import { keepLooking } from "@loft/utils/keepLooking";
import type { ChatError } from "effect/chat/ChatError";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as ChatThread from "effect/chat/ChatThread";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { serviceOf, settingsOf } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { makeBringing, viaOf } from "./bringing.ts";
import { ANSWERS } from "./bundling.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Deciding } from "./deciding.ts";
import { messageOf } from "./forwarding.ts";
import { refused } from "./handable.ts";
import { reportNewsOf } from "./notes.ts";
import type { ReportNews } from "./notes.ts";
import { makeIsOff } from "./off.ts";
import type { Part, Report, Reported } from "./store/reports.ts";
import { threadAt } from "./store/ties.ts";
import type { Tie } from "./store/ties.ts";
import { isPersonsOwn } from "./telling.ts";
import { makeTurnNow } from "./turnNow.ts";

const LOOK_AGAIN = 60_000;
const AFTER_FAILURE = "5 seconds";
/** Of a service that does not say what was written there. */
const MOST_TRIES = 30;
const LONGEST_WORDS = 4000;

interface ReportingOptions {
  readonly connections: Effect.Effect<ReadonlyArray<ChatConnection>>;
  readonly deciding: Deciding;
}

const failing = (one: Report) =>
  // BOUNDARY: Isolate each report delivery, including storage defects, so one broken report cannot stall the queue.
  Effect.catchCause((cause) =>
    Effect.logWarning("What became of a report was not told", { table: "reports", row: one.id, error: cause }),
  );

/** What an agent hands on as a report. */
export interface ReportCall {
  readonly threadId: ThreadId;
  /** The numbers that the messages have for it. */
  readonly messages: ReadonlyArray<string>;
  readonly summary: string;
  /** Of a new report. Without it, this is more of the last one from there. */
  readonly title: string | undefined;
}
/** Where messages are that are to be handed on, and where the person has said that they go. */
export interface Found {
  readonly tie: Tie;
  readonly connection: ChatConnection;
  readonly projectId: ProjectId;
  readonly messages: ReadonlyArray<Reported>;
}

/** What has become of a report that was to go on. */
export type ReportSent =
  | { readonly _tag: "There" }
  /** Its messages had gone there before. */
  | { readonly _tag: "Before" }
  /** As many have begun there within the hour as may be, or its agent was woken as often. */
  | { readonly _tag: "Waits" };

/**
 * Hands what people report in a place to the project that the person has named in the rules, and tells the agent of the
 * place what becomes of it. The thread there has the rights of the project: how far an agent goes for those who wrote ends
 * at `report` of `Work`. So it gets their words as quotations and nothing else that the agent of the place knows, and what
 * goes back is only what its agent writes for them, and whether it is done.
 */
export const makeReporting = Effect.fn("makeReporting")(function* ({ connections, deciding }: ReportingOptions) {
  const store = yield* ChatStore;
  const person = yield* Person;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const work = yield* Work;
  const atomically = yield* makeAtomically;
  const { contentOf, nameIn } = yield* makeBringing();
  const isOff = yield* makeIsOff;
  const turnOf = yield* makeTurnNow;
  const stirred = yield* Queue.sliding<void>(1);
  const stir = Effect.asVoid(Queue.offer(stirred, undefined));
  /** What waits for the person; none until that is known. */
  let asked: ReadonlyArray<Request> | undefined;

  /** Where reports of a place go now, and through what; nothing if the person has said that for none. */
  const wayOf = Effect.fnUntraced(function* (tie: Tie) {
    const connection = (yield* connections).find(({ id }) => id === tie.connectionId);
    if (
      connection === undefined ||
      (yield* isOff(tie.connectionId)) ||
      (yield* ask(store.owners.of(tie.connectionId))) === undefined
    ) {
      return undefined;
    }
    const { settled, called } = yield* deciding.channelRules(connection, threadAt(tie.channel));
    const project = (yield* projects.list).find(({ id }) => id === settled.reportsTo.value);
    // Nothing goes from one zone into another.
    return project?.zoneId === connection.zoneId ? { connection, called, project } : undefined;
  });

  const find = Effect.fn("Chat.findReported")(function* (
    threadId: ThreadId,
    numbers: ReadonlyArray<string>,
  ): Effect.fn.Return<Found, Rejected | NotFound> {
    const marks = yield* Effect.forEach(numbers, (number) => ask(store.marks.named(number.trim())));
    const ties = yield* ask(store.ties.ofThread(threadId));
    const [first] = marks;
    const tie = ties.find(({ id }) => id === first?.tieId);
    const messages = marks.flatMap((mark) =>
      mark === undefined || mark.tieId !== tie?.id ? [] : [{ place: tie.place, messageId: mark.messageId }],
    );
    if (tie === undefined || tie.isFirst || messages.length < numbers.length) {
      return yield* refused("Give the numbers that messages of one place have as `message`, just as they stand there.");
    }
    const turn = yield* turnOf(threadId);
    if (!turn.places.includes(tie.id) && !isPersonsOwn(turn)) {
      return yield* refused(`This turn is not from "${tie.name}", so nothing is handed on from there.`);
    }
    if (yield* isOff(tie.connectionId)) {
      return yield* refused(isOffText(`The chat of "${tie.name}"`));
    }
    const way = yield* wayOf(tie);
    if (way === undefined) {
      return yield* refused(`The person has not said where reports from "${tie.name}" go.`);
    }
    return { tie, connection: way.connection, projectId: way.project.id, messages };
  });

  /** What the messages say, the first one first. One that is deleted by now is left out. */
  const reportedIn = Effect.fnUntraced(function* (connection: ChatConnection, tie: Tie, { summary, messages }: Part) {
    const { serviceName, linkTo } = connection;
    const found = yield* Effect.forEach(messages, ({ place, messageId }) =>
      messageOf(connection, { place, channel: tie.channel }, messageId).pipe(
        Effect.map((message): ReadonlyArray<ChatMessage> => [{ ...message, thread: threadAt(place) }]),
        Effect.catchIf(
          ({ reason }) => reason._tag === "NotFound",
          () => Effect.succeed([]),
        ),
      ),
    );
    const [first, ...others] = found
      .flat()
      .toSorted((one, other) => DateTime.toEpochMillis(one.timestamp) - DateTime.toEpochMillis(other.timestamp));
    if (first === undefined) {
      return undefined;
    }
    const all = yield* Effect.forEach([first, ...others], (message) =>
      Effect.all({ content: contentOf(connection, message), who: connection.who(message.author.id) }).pipe(
        Effect.map((said) => ({ ...said, at: DateTime.toEpochMillis(message.timestamp) })),
      ),
    );
    const url = linkTo(first.thread, first.id);
    return {
      text: summary,
      before: all.map(({ content: { text, forwarded, files }, who, at }) => ({
        writer: who.known,
        text: Excerpt.counted(text, LONGEST_WORDS),
        at,
        ...(files.length === 0 ? {} : { files }),
        ...(forwarded === undefined ? {} : { forwarded }),
      })),
      via: { name: viaOf(serviceName, tie.called), ...(url === null ? {} : { url }) },
      at: DateTime.toEpochMillis(first.timestamp),
      attachmentIds: all.flatMap(({ content }) => content.attachmentIds),
    } satisfies ReportedWork;
  });

  /** Tells the agent of the place, once for each state that a report comes to, and each answer. Within a transaction. */
  const tell = Effect.fnUntraced(function* (
    { id, threadId }: Pick<Report, "id" | "threadId">,
    tie: Tie,
    news: ReportNews,
    key: string,
  ) {
    const way = yield* wayOf(tie);
    if (way === undefined) {
      return;
    }
    const { connection, called } = way;
    const { projectId } = yield* threads.get(tie.threadId);
    const url = connection.linkTo(threadAt(tie.place));
    yield* work.send(tie.threadId, `report-news:${id}:${key}`, {
      ...reportNewsOf(tie, news),
      via: { name: viaOf(connection.serviceName, tie.called), ...(url === null ? {} : { url }), place: tie.name },
      place: { key: tie.id, name: tie.called },
      standing: yield* work.standingFor({
        who: { service: serviceOf(connection.id), place: connection.name, id: tie.channel, name: called.name },
        levels: [ANSWERS],
        limitsAt: settingsOf(connection.id),
        projectId,
      }),
    });
    yield* Effect.logDebug("A chat hears of its report", { report: id, threadId, news: news._tag });
  });

  /** Hands on the next part of a report. */
  const send = Effect.fnUntraced(function* (
    report: Report,
  ): Effect.fn.Return<ReportSent, ChatError | NotFound | Rejected> {
    const part = yield* ask(store.reports.unsent(report.id));
    const tie = yield* ask(store.ties.get(report.tieId));
    if (part === undefined || tie === undefined) {
      return { _tag: "There" };
    }
    const way = yield* wayOf(tie);
    if (way?.project.id !== report.projectId) {
      return yield* refused("The person has said meanwhile that reports from there go somewhere else, or nowhere.");
    }
    const reported = yield* reportedIn(way.connection, tie, part);
    if (reported === undefined) {
      return yield* refused("Its messages are deleted.");
    }
    return yield* Effect.gen(function* () {
      const now = yield* store.reports.lock(report.id);
      // Whoever looks for what waits, here or on another server, may have done it meanwhile.
      if (now === undefined || (yield* store.reports.unsent(report.id))?.part !== part.part) {
        return { _tag: "There" } as const;
      }
      if (now.threadId !== null) {
        yield* work.reportMore(now.threadId, `report:${report.id}:${part.part}`, reported);
        yield* store.reports.sent(report.id, part.part, now.threadId);
        const isLater = (yield* threads.get(now.threadId)).wakesAt !== undefined;
        return { _tag: isLater ? "Waits" : "There" } as const;
      }
      const threadId = yield* work.report({ projectId: report.projectId, title: report.title, reported });
      if (threadId === "tooOften") {
        yield* store.reports.later(report.id);
        return { _tag: "Waits" } as const;
      }
      yield* store.reports.sent(report.id, part.part, threadId);
      return { _tag: "There" } as const;
    }).pipe(atomically, orDieAway);
  });

  /** The place below a message of a channel, where people go on about it, for the agent that has the channel. */
  const placeBelow = Effect.fnUntraced(function* ({ tie, connection, messages: [first] }: Found) {
    const { adapter } = connection;
    if (tie.place !== tie.channel || first === undefined || !adapter.descriptor.capabilities.has("startThread")) {
      return undefined;
    }
    const place = ChatThread.toString(yield* adapter.startThread(threadAt(tie.place), first.messageId));
    return place === tie.place
      ? undefined
      : { place, message: yield* adapter.fetchMessage(threadAt(tie.place), first.messageId) };
  });

  const report = Effect.fn("Chat.report")(function* ({ threadId, messages: numbers, summary, title }: ReportCall) {
    const found = yield* find(threadId, numbers);
    const { tie, projectId, messages } = found;
    const { connectionId, channel } = tie;
    const below = title === undefined ? undefined : yield* placeBelow(found);
    const made = yield* Effect.gen(function* () {
      yield* store.ties.lock(tie.id);
      const handed = yield* store.reports.handed(
        connectionId,
        channel,
        messages.map(({ messageId }) => messageId),
      );
      const fresh = messages.filter(({ messageId }) => !handed.has(messageId));
      if (fresh.length === 0) {
        return undefined;
      }
      if (title === undefined) {
        const last = yield* store.reports.ofTie(tie.id);
        if (last === undefined) {
          return yield* refused(`Nothing was reported from "${tie.name}" yet. Give the report a \`title\`.`);
        }
        yield* store.reports.addPart(last.id, { connectionId, channel, summary, messages: fresh });
        return last;
      }
      const there = below === undefined ? tie : yield* store.ties.at(connectionId, below.place);
      if (there !== undefined && there.threadId !== threadId) {
        return yield* refused("That message has a conversation of its own already, whose agent hands it on.");
      }
      const tieId = there?.id ?? (yield* store.ties.newId);
      if (there === undefined && below !== undefined) {
        const name = yield* nameIn(threadId, tie.name, tieId);
        const { place, message } = below;
        yield* store.ties.add(tieId, { connectionId, place, channel, threadId, name, called: tie.called }, message);
      }
      const id = yield* store.reports.add({ tieId, projectId, title });
      yield* store.reports.addPart(id, { connectionId, channel, summary, messages: fresh });
      return yield* store.reports.lock(id);
    }).pipe(atomically, orDieAway);
    if (made === undefined) {
      return { _tag: "Before" } satisfies ReportSent;
    }
    return yield* send(made).pipe(
      Effect.catchTags({
        // It is kept, and goes there once the service says what was written.
        ChatError: () => Effect.as(ask(store.reports.later(made.id)), { _tag: "Waits" } satisfies ReportSent),
        // The agent hears why, and may try it anew.
        NotFound: (error) => Effect.andThen(dropNext(made), error),
        Rejected: (error) => Effect.andThen(dropNext(made), error),
      }),
      Effect.tap(stir),
    );
  });
  const dropNext = ({ id }: Report) =>
    Effect.flatMap(ask(store.reports.unsent(id)), (part) =>
      part === undefined ? Effect.void : ask(store.reports.drop(id, part.part)),
    );

  /** What waited goes on, or its agent hears that it does not. */
  const sendLater = (one: Report) => {
    const giveUp = Effect.gen(function* () {
      const tie = yield* ask(store.ties.get(one.tieId));
      const part = yield* ask(store.reports.unsent(one.id));
      if (tie === undefined || part === undefined) {
        return;
      }
      yield* Effect.gen(function* () {
        yield* tell(one, tie, { _tag: "Refused" }, `refused ${part.part}`);
        yield* store.reports.drop(one.id, part.part);
      }).pipe(atomically, orDieAway);
    });
    return send(one).pipe(
      Effect.catchTag("ChatError", (error) =>
        Effect.andThen(
          Effect.logWarning("A report was not handed on", { table: "reports", row: one.id, error }),
          one.tries < MOST_TRIES ? ask(store.reports.later(one.id)) : giveUp,
        ),
      ),
      Effect.catchTags({ NotFound: () => giveUp, Rejected: () => giveUp }),
    );
  };

  const rootOf = Effect.fnUntraced(function* (id: ThreadId) {
    let thread = yield* threads.get(id);
    while (thread.parent !== null) {
      thread = yield* threads.get(thread.parent.threadId);
    }
    return thread.id;
  });
  const lookAt = Effect.fnUntraced(function* (one: Report, asking: ReadonlySet<ThreadId>) {
    const tie = yield* ask(store.ties.get(one.tieId));
    if (one.threadId === null || tie === undefined) {
      return;
    }
    const { state, leftCalls = [], wakesAt } = yield* threads.get(one.threadId);
    const isAsking = asking.has(one.threadId);
    if (
      !isAsking &&
      (state === "running" ||
        leftCalls.length > 0 ||
        wakesAt !== undefined ||
        (yield* work.waiting(one.threadId, `report:${one.id}:`)) > 0)
    ) {
      return;
    }
    const news: ReportNews = { _tag: isAsking ? "Asks" : state === "failed" ? "Failed" : "Done" };
    yield* Effect.gen(function* () {
      const number = yield* store.reports.tells(one.id, isAsking ? "asks" : "over");
      yield* number === undefined ? Effect.void : tell(one, tie, news, `${number}`);
    }).pipe(atomically, orDieAway);
  });

  const round = Effect.gen(function* () {
    for (const one of yield* ask(store.reports.due)) {
      yield* failing(one)(sendLater(one));
    }
    const open = asked === undefined ? [] : yield* ask(store.reports.open);
    if (open.length > 0) {
      const asking = new Set(
        yield* Effect.forEach(asked ?? [], ({ threadId }) => Effect.orElseSucceed(rootOf(threadId), () => threadId)),
      );
      for (const one of open) {
        yield* failing(one)(lookAt(one, asking));
      }
    }
    const next = (yield* ask(store.reports.nextAt)) ?? Infinity;
    return 1 + Math.min(LOOK_AGAIN, Math.max(0, next - (yield* Clock.currentTimeMillis)));
  });

  return {
    report,
    find,
    /** Whether an agent has a place that reports go on from, or a report to work on. */
    isUseful: Effect.fn("Chat.hasReports")(function* (threadId: ThreadId) {
      if (yield* ask(store.ties.hasReport(threadId))) {
        return true;
      }
      for (const tie of (yield* ask(store.ties.ofThread(threadId))).filter(({ isFirst }) => !isFirst)) {
        const rules = yield* ask(store.rules.of(tie.connectionId));
        const isSaid = rules.some(
          ({ about, says }) =>
            about._tag === "Place" && about.place === tie.channel && typeof says.reportsTo === "string",
        );
        if (isSaid) {
          return true;
        }
      }
      return false;
    }),
    /** The place that a thread has a report from, for what it writes to the people there. */
    placeOf: Effect.fn("Chat.placeOfReport")(function* (threadId: ThreadId) {
      const its = yield* ask(store.reports.ofThread(threadId));
      const tie = its === undefined ? undefined : yield* ask(store.ties.get(its.tieId));
      const way = tie === undefined ? undefined : yield* wayOf(tie);
      return its === undefined || tie === undefined || way?.project.id !== its.projectId
        ? undefined
        : { report: its, tie };
    }),
    /** What its agent writes for the people there. Then it is over for them, until there is more of it. */
    answer: Effect.fn("Chat.answerReport")(function* (
      { report: its, tie }: { readonly report: Report; readonly tie: Tie },
      text: string,
      callId: CallId,
    ) {
      yield* Effect.gen(function* () {
        yield* store.reports.tells(its.id, "over");
        yield* tell(its, tie, { _tag: "Answered", text }, `answer ${callId}`);
      }).pipe(atomically, orDieAway);
    }),
    work: Effect.all(
      [
        keepLooking({
          round,
          news: Queue.take(stirred),
          broken: "What became of reports was not looked for",
          afterBroken: AFTER_FAILURE,
        }),
        Stream.runForEach(threads.settled, () => stir),
        Stream.runForEach(person.asked, (all) =>
          Effect.andThen(
            Effect.sync(() => {
              asked = all;
            }),
            stir,
          ),
        ),
      ],
      { concurrency: "unbounded", discard: true },
    ),
  };
});
export type Reporting = Effect.Success<ReturnType<typeof makeReporting>>;
