import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { AttachmentId } from "@loft/domain/Attachment";
import { EnvironmentId } from "@loft/domain/Environment";
import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import type { Rejected } from "@loft/domain/error";
import { projectOf } from "@loft/domain/testing/threads";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { Hooks } from "@loft/plugin/server/Hooks";
import { Keychain } from "@loft/plugin/server/Keychain";
import { Projects } from "@loft/plugin/server/Projects";
import { Outcomes } from "@loft/plugin/server/Outcomes";
import type { KnownOutcomes } from "@loft/plugin/server/Outcomes";
import { Waits } from "@loft/plugin/server/Waits";
import type { WaitingFor } from "@loft/plugin/server/Waits";
import { Work } from "@loft/plugin/server/Work";
import type { Asking, BeginWork } from "@loft/plugin/server/Work";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as TestClock from "effect/testing/TestClock";

import type { SaveAutomation } from "../src/Automation.ts";
import { AutomationStore } from "../src/server/AutomationStore.ts";
import { AutomationStoreTest } from "../src/server/AutomationStoreTest.ts";
import { Automations } from "../src/server/Automations.ts";
import { AutomationsLive } from "../src/server/AutomationsLive.ts";
import { SourcesLive } from "../src/server/SourcesLive.ts";
import { tools } from "../src/server/tools.ts";
import { outcomes } from "../src/server/outcomes.ts";
import { waits } from "../src/server/waits.ts";

export const NOON = Date.UTC(2026, 0, 1, 12);
export const NEW_THREAD = { _tag: "NewThread", model: ModelId.make("demo/echo"), effort: null } as const;
const ENVIRONMENT = EnvironmentId.make("00000000-0000-4000-8000-000000000001");
const bytesOf = (text: string) => new TextEncoder().encode(text);
const newId = () => crypto.randomUUID();

/** What agents were asked, and where. */
interface Sent {
  readonly threadId: ThreadId;
  readonly asking: Asking;
  /** Of a thread that was begun for it. */
  readonly begun?: Omit<BeginWork, "asking">;
}

/**
 * Loft for this plugin, without a server: automations as they are, over these tables. A server may end, and others go on
 * over the same.
 */
export const makeAutomationHere = Effect.fnUntraced(function* <E = never>(
  Stores: Layer.Layer<AutomationStore | SqlClient.SqlClient, E> = Layer.merge(AutomationStoreTest, WithoutDatabase),
) {
  yield* TestClock.setTime(NOON);
  const stores = yield* Layer.build(Stores);
  const host = yield* makePluginHost("automation");
  const sent: Array<Sent> = [];
  const files: Array<string> = [];
  const waiting: Array<WaitingFor> = [];
  const saying: Array<KnownOutcomes> = [];
  const projects: Array<Project> = [];
  const settled = new Set<ProjectId>();
  /** How many messages the thread has not read yet, and why nothing can be begun. */
  const loft = { unread: 0, problem: undefined as Rejected | undefined };
  /** Of messages to threads that are there: each comes once. */
  const keys = new Set<string>();

  const around = Layer.mergeAll(
    host.layer,
    Layer.succeedContext(stores),
    Layer.mock(Hooks, { addressOf: (hook, key) => ({ path: `/${hook}/${key}`, url: null }) }),
    Layer.mock(Keychain, {
      seal: (name, secret) => Effect.succeed(bytesOf(`${name} ${Redacted.value(secret)}`)),
      open: (name, sealed) =>
        Effect.sync(() => {
          const text = new TextDecoder().decode(sealed);
          return text.startsWith(`${name} `) ? Option.some(Redacted.make(text.slice(name.length + 1))) : Option.none();
        }),
    }),
    Layer.mock(Projects, {
      list: Effect.sync(() => [...projects]),
      settled: (ids) => Effect.sync(() => new Set(ids.filter((id) => settled.has(id)))),
      make: (name, _parentId, wanted) =>
        Effect.sync(() => {
          const id = ProjectId.make(wanted ?? newId());
          const known = projects.find((one) => one.id === id);
          const made = known ?? projectOf(id, { name });
          if (known === undefined) {
            projects.push(made);
          }
          return made;
        }),
    }),
    Layer.succeed(Waits, { add: (one) => Effect.sync(() => void waiting.push(one)) }),
    Layer.succeed(Outcomes, { add: (one) => Effect.sync(() => void saying.push(one)) }),
    SecureRandom.layerWebCrypto,
    Layer.mock(Work, {
      begin: ({ asking, ...begun }) =>
        Effect.suspend(() => {
          if (loft.problem !== undefined) {
            return Effect.fail(loft.problem);
          }
          const threadId = ThreadId.make(newId());
          sent.push({ threadId, asking, begun });
          return Effect.succeed(threadId);
        }),
      send: (threadId, key, asking) =>
        Effect.sync(() => {
          if (!keys.has(key)) {
            keys.add(key);
            sent.push({ threadId, asking });
          }
        }),
      keep: ({ bytes }) =>
        Effect.sync(() => {
          files.push(new TextDecoder().decode(bytes));
          return AttachmentId.make(`file-${files.length}`);
        }),
      waiting: () => Effect.sync(() => loft.unread),
      joined: (all) => Effect.succeed(all.find((standing) => standing !== null) ?? null),
      reachOf: () =>
        Effect.succeed({
          isForOutside: false,
          hasProject: () => true,
          hasZone: () => true,
          threads: (ids) => Effect.succeed(new Set(ids)),
          standing: null,
          standsBehind: () => Effect.succeed(true),
        }),
      environmentsFor: () => Effect.succeed([ENVIRONMENT]),
    }),
  );

  const start = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const context = yield* Layer.buildWithScope(
      Layer.fresh(
        Layer.mergeAll(tools, waits, outcomes).pipe(
          Layer.provideMerge(AutomationsLive),
          Layer.provideMerge(SourcesLive),
          Layer.provideMerge(around),
        ),
      ),
      scope,
    );
    const automations = Context.get(context, Automations);
    yield* Effect.forkIn(automations.work, scope);
    return { ...automations, context, stop: Scope.close(scope, Exit.void) };
  });

  return {
    ...host,
    store: Context.get(stores, AutomationStore),
    sent,
    /** Those that were stored to go with a message. */
    files,
    loft,
    projects,
    start,
    settleProject: (id: ProjectId, isSettled: boolean) =>
      Effect.sync(() => {
        if (isSettled) {
          settled.add(id);
        } else {
          settled.delete(id);
        }
      }),
    thread: (more: Partial<Thread> = {}) =>
      Effect.tap(host.thread(more), ({ projectId }) =>
        Effect.sync(() => {
          if (!projects.some(({ id }) => id === projectId)) {
            projects.push(projectOf(projectId));
          }
        }),
      ),
    /** What will wake a thread. */
    waitsOf: ({ id }: Pick<Thread, "id">) =>
      Effect.map(
        Effect.forEach(waiting, ({ of }) => of([id])),
        (all) => all.flat(),
      ),
    /** What it knows of the work of projects. */
    outcomes: Effect.suspend(() =>
      Effect.map(
        Effect.forEach(saying, ({ all }) => all),
        (all) => all.flat(),
      ),
    ),
    /** What was asked, once it is so much. Each look lets time pass, and how many looks it takes depends on the machine. */
    asked: (count: number, step: Duration.Input = "5 minutes") =>
      Effect.sync(() => [...sent]).pipe(
        passing(step),
        waitUntil(`${count} messages`, (all) => all.length >= count),
      ),
  };
});

export const saved = (thread: Pick<Thread, "projectId">, more: Partial<SaveAutomation> = {}): SaveAutomation => ({
  projectId: thread.projectId,
  title: "Look around",
  prompt: "What is new?",
  trigger: { _tag: "Request", proof: null, filters: [] },
  destination: NEW_THREAD,
  isOn: true,
  ...more,
});
