import { ModelId } from "@loft/domain/Model";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import type { AttachmentId } from "@loft/domain/Attachment";
import type * as Environment from "@loft/domain/Environment";
import type * as Thread from "@loft/domain/Thread";
import type * as Project from "@loft/domain/Project";
import type * as Zone from "@loft/domain/Zone";
import { namedIn, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";

import { Requests } from "../../../src/access/Requests.ts";
import { deleteProject, removeForGood } from "../../../src/actions/deleteProject.ts";
import { AgentRunner } from "../../../src/agent/AgentRunner.ts";
import { Attachments } from "../../../src/files/Attachments.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { pending, ThreadInbox } from "../../../src/history/ThreadInbox.ts";
import { DataDirectory } from "../../../src/site/DataDirectory.ts";
import { ThreadEvents } from "../../../src/threads/ThreadEvents.ts";
import { Threads } from "../../../src/threads/Threads.ts";
import { reportsIn, texts } from "../plain.ts";
import { childrenOf, itemsOf, lastPosition } from "../threads.ts";

// What people and agents do in a server that is there, for tests at that level.

// Of what is counted up a name is made at once: others may count on while this one waits.
let names = 0;
export const zone = Effect.gen(function* () {
  const name = `zone ${(names += 1)}`;
  return yield* (yield* Catalog).createZone({ name, settings: {} });
});

/** This machine under a name of its own, with a folder for the test: commands start in the real home folder. */
export const environment = Effect.fnUntraced(function* (zoneId: Zone.ZoneId) {
  const name = `env-${(names += 1)}`;
  const cwd = `${(yield* DataDirectory).path}/${name}`;
  yield* (yield* FileSystem.FileSystem).makeDirectory(cwd);
  const created = yield* (yield* Catalog).createEnvironment({
    name,
    target: { _tag: "Local" },
    zones: onlyIn(zoneId),
  });
  return { ...created, cwd };
});

/**
 * One that is there, with a message that no agent has been woken for: for what is not about agents, which take longer. A new
 * project of it is in the zone of its environments.
 */
export const unasked = Effect.fnUntraced(function* (
  environments: ReadonlyArray<Pick<Environment.Environment, "id" | "zones">> = [],
  projectId: Project.NewPlace["parentId"] = null,
  zoneId: Zone.ZoneId | undefined = projectId === null ? namedIn(environments[0]?.zones ?? NO_ZONE)[0] : undefined,
) {
  return yield* (yield* Threads).start("user", {
    place: {
      parentId: projectId,
      environmentIds: environments.map(({ id }) => id),
      ...(zoneId === undefined ? {} : { zoneId }),
    },
    model: ModelId.make("demo/echo"),
    effort: null,
    message: { text: "test", attachmentIds: [] },
  });
});

/** An idle thread that has answered its first message. */
export const thread = Effect.fnUntraced(function* (
  environments: ReadonlyArray<Environment.Environment> = [],
  projectId: Project.NewPlace["parentId"] = null,
  zoneId?: Zone.ZoneId,
) {
  const created = yield* unasked(environments, projectId, zoneId);
  yield* (yield* AgentRunner).wake(created.id);
  yield* settled(created.id, 0);
  return created;
});

/** Waits until the thread has said something after a position and works no more, and answers with that. */
export const settled = Effect.fnUntraced(function* (id: Thread.ThreadId, position: number) {
  const [events, threads] = [yield* ThreadEvents, yield* Threads];
  let last = 0;
  let state: Thread.ThreadState | undefined;
  yield* events.after(id, null).pipe(
    Stream.takeUntilEffect((event) => {
      if (event._tag === "Turns") {
        last = event.turns.flatMap(({ items }) => items).at(-1)?.position ?? last;
      }
      state = event._tag === "State" ? event.state : state;
      return event._tag === "State" && event.state !== "running" && last > position
        ? // Its state is read before its items, and may be from before it began with these.
          Effect.map(Effect.orDie(threads.get(id)), (now) => now.state !== "running")
        : Effect.succeed(false);
    }),
    Stream.runDrain,
    waitFor(`thread ${id} at rest with something after ${position}`, () => ({ state, last })),
  );
  return yield* itemsOf(id, position);
});

export const say = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string) {
  const threads = yield* Threads;
  const position = yield* lastPosition(id);
  yield* threads.enqueue(id, { source: "user", text });
  yield* (yield* AgentRunner).wake(id);
  return yield* settled(id, position);
});

export const start = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string) {
  yield* (yield* Threads).enqueue(id, { source: "user", text });
  yield* (yield* AgentRunner).wake(id);
});

/**
 * Waits until as many questions of a thread are open, and answers with them. An agent that rests asks nothing more, so
 * then this fails at once, with what the agent has said in their place.
 */
export const askedBy = Effect.fnUntraced(function* (id: Thread.ThreadId, count = 1) {
  const [requests, threads] = [yield* Requests, yield* Threads];
  const open = Effect.map(requests.ofThread(id), (all) => all.filter(({ answer }) => answer === null));
  return yield* Effect.gen(function* () {
    // In this order, as each may come of the one before while this looks: a message that waits, such as one from outside,
    // which has a turn of its own later, that turn, and the question.
    const isWaiting = (yield* pending(yield* ThreadInbox, id)).length > 0;
    const { state } = yield* threads.get(id);
    const found = yield* open;
    const items = state === "running" ? [] : yield* itemsOf(id);
    const end = items.at(-1)?.content;
    // One that has still to begin has only been told something.
    const isDone = end?._tag === "Failure" || (end?._tag === "Assistant" && end.toolCalls.length === 0);
    if (found.length < count && !isWaiting && isDone) {
      const said = texts(items.slice(-3)).join("\n");
      return yield* Effect.die(
        new Error(`Thread ${id} rests, and ${found.length} of ${count} questions came:\n${said}`),
      );
    }
    return found;
  }).pipe(waitUntil(`${count} open questions of thread ${id}`, (found) => found.length >= count));
});

/** Has the agent do something that the person is asked about first, and answers with the question. */
export const askedFor = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string) {
  yield* start(id, text);
  return yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
});

/**
 * Waits until the agent has gone on without a call. One that ends before that is no such call: the agent has its result,
 * and there is nothing to tell it later.
 */
export const leftCall = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  yield* (yield* Threads)
    .get(id)
    .pipe(waitUntil(`the agent of thread ${id} to go on without a call`, ({ leftCalls = [] }) => leftCalls.length > 0));
});
/** What a call came to that the agent went on without, once it has heard so and rests. */
export const outcomeIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const threads = yield* Threads;
  const heard = Effect.gen(function* () {
    const { state } = yield* threads.get(id);
    const items = yield* itemsOf(id);
    return state === "running"
      ? undefined
      : items.flatMap(({ content }) => (content._tag === "Outcome" ? [content] : [])).at(-1);
  });
  return yield* heard.pipe(
    waitUntil(`what a call of thread ${id} came to`, (outcome) => outcome !== undefined),
    Effect.flatMap(Effect.fromNullishOr),
  );
});

/** Waits until the thread and its subagents have nothing to do, and answers with all of its items. */
export const quiet = Effect.fnUntraced(function* (id: Thread.ThreadId, reports: number) {
  const threads = yield* Threads;
  const family = Effect.gen(function* () {
    const states = [yield* threads.get(id), ...(yield* childrenOf(id))].map(({ state }) => state);
    const items = yield* itemsOf(id);
    return { states, reports: reportsIn(items).length, items };
  });
  const { items: all } = yield* family.pipe(
    waitUntil(
      `thread ${id} and its subagents at rest, with ${reports} reports`,
      (now) => !now.states.includes("running") && now.reports >= reports,
    ),
  );
  return all;
});

export const attach = Effect.fnUntraced(function* (name: string, bytes: Uint8Array, mimeType = "text/plain") {
  return yield* (yield* Attachments).add({ name, mimeType, content: Stream.make(bytes) }, null);
});

/** All that is in one. */
export const attached = Effect.fnUntraced(function* (id: AttachmentId) {
  return yield* Stream.mkUint8Array(ByteSource.content(yield* (yield* Attachments).open(id)));
});

/** Deletes a project, and forgets it at once, as it is once nobody has restored it. */
export const removeProject = Effect.fnUntraced(function* (id: Project.ProjectId, children?: Project.Children) {
  yield* deleteProject(id, children);
  yield* removeForGood(id);
});
