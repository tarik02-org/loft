import { ask } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import { mentionHref, mentionsIn, parseMentionHref } from "@loft/domain/Mention";
import type { MentionKind } from "@loft/domain/Mention";
import { inFamily } from "@loft/domain/projectTree";
import { ProjectId } from "@loft/domain/Project";
import { isAwaited } from "@loft/domain/Request";
import type { Ask } from "@loft/domain/Request";
import { LOFT } from "@loft/domain/Subscription";
import type { EventSource, NewSubscription } from "@loft/domain/Subscription";
import { ThreadId } from "@loft/domain/Thread";
import type { ThreadMeta } from "../history/ThreadStore.ts";
import type { McpEvent } from "@loft/mcp/McpEvents";
import * as Iso from "@loft/utils/Iso";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Requests } from "../access/Requests.ts";
import { History } from "../history/History.ts";
import type { Mark } from "../history/Mark.ts";
import { limitingIn, restored } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { lastWordOf } from "../threads/lastWord.ts";
import { readableFrom } from "../threads/readable.ts";
import { Threads } from "../threads/Threads.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";
import type { Kept } from "./SubscriptionStore.ts";

export const ENDED = "thread.ended";
export const FAILED = "thread.failed";
export const ASKS = "thread.asks";

export const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

const About = Schema.Struct({
  thread: Schema.optionalKey(Schema.String),
  project: Schema.optionalKey(Schema.String),
  inside: Schema.optionalKey(Schema.Boolean),
});
export const decodeAbout = Schema.decodeUnknownEffect(About, { onExcessProperty: "error" });
const inputSchema = {
  type: "object",
  properties: {
    thread: {
      type: "string",
      description: "The link of one thread, loft:thread/…, which may be a subagent. Without it, all of a project",
    },
    project: {
      type: "string",
      description: "The link of the project, loft:project/…. Without it, the one of this thread",
    },
    inside: { type: "boolean", description: "Whether projects inside that one count too, within reach" },
  },
};

/** What Loft tells of its own threads. */
export const OWN: EventSource = {
  server: LOFT,
  events: [
    {
      name: ENDED,
      description: "The agent of another thread is done with its turn: it answered, failed or was stopped.",
      inputSchema,
    },
    { name: FAILED, description: "The same, only where it failed.", inputSchema },
    {
      name: ASKS,
      description: "The agent of another thread asks the person for something, and waits. Only they can answer.",
      inputSchema,
    },
  ],
  problem: null,
};

export const isOfLoft = ({ server }: Pick<Kept, "server">) => server === LOFT;

/** The ID in a link, or in a mention around one; nothing if it is to something else. */
export const linkedIn = (kind: MentionKind, link: string): string | undefined => {
  const target = parseMentionHref(link.trim()) ?? mentionsIn(link)[0];
  return target?.plugin === undefined && target?.kind === kind ? target.id : undefined;
};

/** In a few words, without what the agent says of it. */
const wordsOf: (ask: Ask) => string = Match.valueTags({
  Approval: ({ action }) => `leave for ${action.kind} on ${action.target}`,
  Form: ({ from, message }) => `${from}: ${message}`,
  Visit: ({ from, message }) => `${from}: ${message}`,
  Credential: ({ service, address }) =>
    `a credential${[service, address].map((one) => (one === undefined ? "" : ` · ${one}`)).join("")}`,
  Install: ({ of, what }) =>
    `leave to ${of._tag === "Build" ? "run its build of Loft" : `add its plugin ${of.name} ${of.version}`}: ${what}`,
  Change: ({ of, why }) => `to have “${of.title}” changed to ${of.value}: ${why}`,
  Questions: ({ questions }) => questions.map(({ question }) => question).join("\n"),
});

/** The same for a program outside: a target may be the name of a credential, and a form has others' words. */
export const wordsForOutside = (asked: Ask): string =>
  asked._tag === "Approval" ? `leave for ${asked.action.kind}` : "an answer";

const ABOUT = /^\{"thread":"([^"]+)"/;
/** The thread that data of such an event is about, as `happened` puts it first. */
export const threadIn = (data: string): string | undefined => ABOUT.exec(data)?.[1];

interface Happened {
  readonly name: string;
  /** The same if it is told twice. */
  readonly id: string;
  readonly thread: ThreadMeta;
  /** Asked only if somebody is to hear of it. */
  readonly data: Effect.Effect<Record<string, string>>;
  /** The same where a program outside had it subscribe, if that is not to know all of it. */
  readonly dataForOutside?: Readonly<Record<string, string>>;
  /** When it began to be so, where that may have been before somebody wanted to hear of it. */
  readonly since?: number;
}

/** What subscriptions to Loft are about. */
export const makeOwnSubjects = Effect.fn("makeOwnSubjects")(function* () {
  const ceilings = yield* Ceilings;
  const projects = yield* Projects;
  const threads = yield* Threads;

  /**
   * What it is about, if that is there and its thread may read it, and so may whoever had it subscribe from outside; or
   * else what is wrong.
   */
  const subject = Effect.fnUntraced(function* (
    { projectId, ceiling: mark, callId }: Pick<Kept, "projectId" | "ceiling" | "callId">,
    input: NewSubscription["arguments"],
    from?: ProjectId,
  ) {
    const about = yield* decodeAbout(input).pipe(Effect.catchTag("SchemaError", ({ message }) => invalid(message)));
    const ceiling = yield* ceilings.under(mark);
    const reached = ceiling === undefined ? undefined : new Set((yield* ceiling.projects).map(({ id }) => id));
    const readableHere = readableFrom(projects, projectId);
    const here = callId === null ? undefined : yield* readableHere(projectId);
    const readable = Effect.fnUntraced(function* (id: ProjectId) {
      const target = reached === undefined || reached.has(id) ? yield* readableHere(id) : undefined;
      return callId === null || (here !== undefined && target !== undefined && inFamily(here, target))
        ? target
        : undefined;
    });
    if (from !== undefined && (yield* readable(from)) === undefined) {
      return yield* invalid("The thread is out of reach");
    }
    const { thread: link, project: place, inside = false } = about;
    if (link !== undefined) {
      const id = linkedIn("thread", link);
      const thread =
        id === undefined ? undefined : Option.getOrUndefined(yield* Effect.option(threads.meta(ThreadId.make(id))));
      return thread === undefined || (yield* readable(thread.projectId)) === undefined
        ? yield* invalid("There is no such thread, or it is in a zone that this one cannot reach")
        : { threadId: thread.id };
    }
    const id = place === undefined ? projectId : linkedIn("project", place);
    const project = id === undefined ? undefined : yield* readable(ProjectId.make(id));
    return project === undefined
      ? yield* invalid("There is no such project, or it is in a zone that this thread cannot reach")
      : { projectId: project.id, inside };
  });

  return {
    subject,
    /** Nobody but a person can bring back what is gone, so those that are about it are over. */
    isOver: (subscription: Kept) =>
      Effect.map(Effect.option(subject(subscription, subscription.arguments)), Option.isNone),
  };
});
export type OwnSubjects = Effect.Success<ReturnType<typeof makeOwnSubjects>>;

/** Tells threads that are subscribed to it what happens in others. */
export const makeOwnEvents = Effect.fn("makeOwnEvents")(function* (options: {
  readonly subject: Effect.Success<ReturnType<typeof makeOwnSubjects>>["subject"];
  readonly take: (subscription: Kept, event: McpEvent, said: Mark | null) => Effect.Effect<void>;
}) {
  const { subject, take } = options;
  const marks = yield* MarkStore;
  const projects = yield* Projects;
  const requests = yield* Requests;
  const store = yield* SubscriptionStore;
  const threads = yield* Threads;
  const history = yield* History;

  const wanted = (name: string) =>
    Effect.map(ask(store.kept({ server: LOFT, state: "active" })), (all) => all.filter(({ event }) => event === name));

  const happened = Effect.fnUntraced(function* ({ name, id, thread, data, dataForOutside, since }: Happened) {
    const listening = yield* wanted(name);
    if (listening.length === 0) {
      return;
    }
    const { own, parents } = yield* Effect.orDie(projects.equipped(thread.projectId));
    const above = new Set(parents.map((parent) => parent.id));
    const hearing = yield* Effect.filter(
      listening,
      Effect.fnUntraced(function* (subscription) {
        const { threadId, startedAt } = subscription;
        // Nobody hears of itself, or of its own subagents, whose answers it gets anyway.
        const isOwn = threadId === thread.id || threadId === thread.parent?.threadId;
        const isBefore = since !== undefined && startedAt !== null && since < startedAt;
        if (isOwn || isBefore) {
          return false;
        }
        const about = yield* Effect.option(subject(subscription, subscription.arguments, own.id));
        if (Option.isNone(about)) {
          return false;
        }
        if ("threadId" in about.value) {
          return about.value.threadId === thread.id;
        }
        const isThere = about.value.projectId === own.id || (about.value.inside && above.has(about.value.projectId));
        // What a subagent does is for its own agent, but what it asks waits for the person like all else.
        return isThere && (thread.parent === null || name === ASKS);
      }),
    );
    if (hearing.length === 0) {
      return;
    }
    const at = Iso.of(yield* Clock.currentTimeMillis);
    const about = {
      thread: mentionHref({ kind: "thread", id: thread.id }),
      title: thread.title,
      project: mentionHref({ kind: "project", id: own.id }),
    };
    const all = yield* data;
    // What its agent says may be the word of who wrote to that one from outside. Whose limit was taken off there has it here.
    const said = restored(yield* ask(marks.of({ threadId: thread.id })));
    yield* Effect.forEach(
      hearing,
      (subscription) => {
        const told = limitingIn(subscription.ceiling) === null ? all : (dataForOutside ?? all);
        return take(subscription, { id, name, at, data: { ...about, ...told } }, said);
      },
      { discard: true },
    );
  });

  return {
    ended: Effect.fn("OwnEvents.ended")(function* (thread: ThreadMeta, hasFailed: boolean) {
      const names = hasFailed ? [ENDED, FAILED] : [ENDED];
      if ((yield* Effect.forEach(names, wanted)).every((all) => all.length === 0)) {
        return;
      }
      const items = yield* history.itemsAfter(thread.id, 0);
      const { state, text } = lastWordOf(items, hasFailed);
      const data = Effect.succeed({ state, text });
      const id = `${thread.id}:${items.at(-1)?.position ?? 0}`;
      yield* Effect.forEach(names, (name) => happened({ name, id: `${name}:${id}`, thread, data }), { discard: true });
    }),
    /** Tells of all that is asked now, each once. */
    asks: Effect.gen(function* () {
      if ((yield* wanted(ASKS)).length === 0) {
        return;
      }
      // One that its agent does not wait for holds up nobody.
      for (const { id, threadId, ask: asked, createdAt } of (yield* requests.open).filter(isAwaited)) {
        const thread = Option.getOrUndefined(yield* Effect.option(threads.meta(threadId)));
        if (thread !== undefined) {
          const data = Effect.succeed({ asks: wordsOf(asked) });
          const dataForOutside = { asks: wordsForOutside(asked) };
          yield* happened({ name: ASKS, id: `${ASKS}:${id}`, thread, data, dataForOutside, since: createdAt });
        }
      }
    }).pipe(Effect.withSpan("OwnEvents.asks")),
  };
});
