import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { TokenId } from "@loft/domain/Auth";
import type { Limits } from "@loft/domain/Auth";
import { CallId } from "@loft/domain/CallId";
import type { CredentialRef } from "@loft/domain/Credential";
import { BUILT_IN, levelNamed } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import { USUAL_LEVEL } from "@loft/domain/LevelId";
import type { Line } from "@loft/domain/Permission";
import { PolicyId, sayingsIn } from "@loft/domain/Policy";
import type { Holding, Policy } from "@loft/domain/Policy";
import type { Answer, Request } from "@loft/domain/Request";
import { resolve } from "@loft/domain/Settings";
import type { Unanswered } from "@loft/domain/Settings";
import type { Approval } from "@loft/plugin/server/Approvers";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { ToolFailure } from "@loft/engine/Tool";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import { Access } from "../../../src/access/Access.ts";
import type { Intended, KeyWanted } from "../../../src/access/Access.ts";
import { AccessLive } from "../../../src/access/AccessLive.ts";
import { CallMark } from "../../../src/access/callMark.ts";
import { Approving } from "../../../src/access/Approving.ts";
import type { AskedForOthers, ByOthers } from "../../../src/access/Approving.ts";
import { requestStoreTest } from "../../../src/access/RequestStoreTest.ts";
import { Requests } from "../../../src/access/Requests.ts";
import { makeRequests } from "../../../src/access/RequestsLive.ts";
import { SaidByHand } from "../../../src/access/SaidByHand.ts";
import { saidByHandTest } from "../../../src/access/SaidByHandTest.ts";
import { accessLimitsTest } from "../../../src/auth/AccessLimitsTest.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { Changes } from "../../../src/changes/Changes.ts";
import { CredentialUses } from "../../../src/credentials/CredentialUses.ts";
import { GivenCredentials } from "../../../src/credentials/GivenCredentials.ts";
import { GivenStore } from "../../../src/credentials/GivenStore.ts";
import { givenStoreTest } from "../../../src/credentials/GivenStoreTest.ts";
import { KeyLeaves } from "../../../src/credentials/KeyLeaves.ts";
import { History } from "../../../src/history/History.ts";
import { joined } from "../../../src/history/Mark.ts";
import type { Mark, Party } from "../../../src/history/Mark.ts";
import { MarkStore } from "../../../src/history/MarkStore.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import type { Equipped } from "../../../src/projects/Projects.ts";
import { Ceilings } from "../../../src/threads/Ceilings.ts";
import { makeCeilings } from "../../../src/threads/CeilingsLive.ts";
import { Threads } from "../../../src/threads/Threads.ts";
import { makeWorkHere } from "./workHere.ts";

const NOTHING_SAID = resolve([]);

type Topic = "policies" | "requests" | "settings";
/** Of all calls that say none of their own. */
export const MARK = "the same";
type Judge = (one: Parameters<Approving["Service"]["decide"]>[0]) => Approval | undefined;

type LetOthers = (one: AskedForOthers) => ByOthers | undefined;
const lettingNobody: LetOthers = () => undefined;
const nobodyJudges: Judge = () => undefined;

/**
 * Who may do what, without a server: `Access`, `Ceilings` and `Requests` as they are, over policies, levels, accesses and
 * places in memory. An agent is whoever calls `check`, and nobody outside has a hand in anything until `isWrittenTo` says
 * so. As the database does, it tells of each change of policies and requests.
 */
export const makeAccessHere = Effect.fnUntraced(function* () {
  const work = makeWorkHere();
  let policies: ReadonlyArray<Policy> = [];
  let level: Level = levelNamed([], USUAL_LEVEL);
  /** Those that somebody has made. */
  let made: ReadonlyArray<Level> = [];
  let calls = 0;
  /** One that its agent has not made before. */
  const call = Effect.sync(() => CallId.make(`call-${(calls += 1)}`));
  const levels = new Map<ThreadId, Level["id"]>();
  const chosenAt = new Map<ThreadId, number>();
  const accesses = new Map<TokenId, Limits | null>();
  const marks = new Map<ThreadId, Mark>();
  /** Of what somebody has written to a thread whose agent has not read it yet: over all of its calls. */
  const coming = new Map<ThreadId, Mark>();
  /** Of calls that have ended, as it was then. */
  const marksOfOver = new Map<CallId, Mark>();
  const uses = new Map<string, ReadonlyArray<string>>();
  const news = yield* PubSub.unbounded<ReadonlyArray<Topic>>();
  const tell = (topic: Topic) => Effect.asVoid(PubSub.publish(news, [topic]));

  let unanswered: Unanswered = "goOn";
  let approver: Judge = nobodyJudges;
  let letOthers: LetOthers = lettingNobody;
  let whileJudging: Effect.Effect<void> = Effect.void;

  const whereIs = (id: ThreadId) => Effect.orDie(Effect.fromNullishOr(work.threads.get(id)));
  const threadHere = (id: ThreadId) =>
    Effect.map(whereIs(id), ({ projectIds }) => {
      const projectId = projectIds.at(-1);
      const levelChosenAt = chosenAt.get(id);
      return threadOf(id, {
        ...(projectId === undefined ? {} : { projectId }),
        ...(levelChosenAt === undefined ? {} : { levelChosenAt }),
      });
    });
  const equipped: Projects["Service"]["equipped"] = (id) =>
    Effect.sync((): Equipped => {
      const { projectIds = [id], zoneId = work.usualZone } = work.projects.get(id) ?? {};
      const line = projectIds.map((one) => projectOf(one, { zoneId }));
      return {
        own: line.at(-1) ?? projectOf(id),
        parents: line.slice(0, -1),
        environments: [],
        settings: NOTHING_SAID,
        layers: [],
        view: { zoneId, words: [], settings: NOTHING_SAID, attached: new Set() },
      };
    });

  const given = Context.get(yield* Layer.build(givenStoreTest(work.threads)), GivenStore);

  const around = Layer.mergeAll(
    Layer.mock(History, {}),
    WithoutDatabase,
    requestStoreTest(work.threads),
    saidByHandTest(work.threads),
    Layer.mock(ThreadStore, {
      openWithParent: () => Effect.void,
      some: (ids) =>
        Effect.forEach(
          ids.filter((id) => work.threads.has(id)),
          threadHere,
        ),
    }),
    accessLimitsTest(accesses),
    Layer.mock(MarkStore, {
      of: ({ threadId, callId }) =>
        Effect.sync(() =>
          joined([
            (callId === undefined ? undefined : marksOfOver.get(callId)) ?? marks.get(threadId) ?? null,
            coming.get(threadId) ?? null,
          ]),
        ),
    }),
    Layer.mock(Threads, {
      get: threadHere,
      meta: threadHere,
      workFrom: Effect.fnUntraced(function* (id) {
        const all = [yield* threadHere(id)];
        for (let next = (yield* whereIs(id)).begunFrom; next !== undefined; next = (yield* whereIs(next)).begunFrom) {
          all.push(yield* threadHere(next));
        }
        return all;
      }),
    }),
    Layer.mock(Projects, {
      comeBack: () => Effect.void,
      equipped,
      get: (id) => Effect.sync(() => projectOf(id, { zoneId: work.projects.get(id)?.zoneId ?? work.usualZone })),
      list: Effect.sync(() =>
        [...work.projects].map(([id, { projectIds, zoneId }]) =>
          projectOf(id, { zoneId, parentId: projectIds.at(-2) ?? null }),
        ),
      ),
      settingsOf: ({ id }) =>
        Effect.sync(() =>
          resolve([
            {
              source: { kind: "global", id: null, name: "Everywhere" },
              settings: { level: levels.get(id) ?? level.id, unanswered },
            },
          ]),
        ),
      saidIn: (id) =>
        Effect.sync(() => {
          const { projectIds = [id], zoneId = work.usualZone } = work.projects.get(id) ?? {};
          return sayingsIn(policies, { zoneId, projectIds });
        }),
    }),
    Layer.mock(Catalog, { toolWords: Effect.succeed([]), levels: Effect.sync(() => made) }),
    Layer.mock(Approving, {
      goesBy: () => Effect.succeed([]),
      decide: (one) =>
        Effect.andThen(
          Effect.suspend(() => whileJudging),
          Effect.sync(() => {
            const approval = approver(one);
            return approval === undefined
              ? undefined
              : { name: "The judge", approval, by: undefined, standing: undefined };
          }),
        ),
      decideForOthers: (one) =>
        Effect.sync(() => {
          const asked = letOthers(one);
          return asked && { name: "The judge", approval: { _tag: "Allow", reason: "", by: 0, leaves: [0] }, asked };
        }),
      titleOf: () => undefined,
    }),
    Layer.succeed(GivenStore, given),
    Layer.mock(GivenCredentials, { here: given.here }),
    Layer.mock(KeyLeaves, { decideBy: () => Effect.void }),
    Layer.mock(CredentialUses, {
      record: (ref, { at = "" }) => Effect.sync(() => uses.set(ref, [...(uses.get(ref) ?? []), at])),
    }),
    Layer.mock(Changes, { topics: Stream.fromPubSub(news), server: "here" }),
  );
  const kept = yield* Layer.build(around);
  /** Another process, over all that is stored. */
  const process = Layer.build(
    AccessLive.pipe(
      Layer.provideMerge(Layer.effect(Requests, makeRequests())),
      Layer.provideMerge(Layer.effect(Ceilings, makeCeilings())),
      Layer.provideMerge(Layer.succeedContext(kept)),
    ),
  );
  const context = yield* process;
  const [access, ceilings, requests, byHand] = [
    Context.get(context, Access),
    Context.get(context, Ceilings),
    Context.get(context, Requests),
    Context.get(context, SaidByHand),
  ];

  return {
    ...work,
    /** All of it, for a service that works with these. */
    context,
    access,
    byHand,
    requests,
    ceilings,
    /** What decides from the server after this one. */
    accessOfNext: Effect.map(process, (next) => Context.get(next, Access)),
    /** Has this decide before the person is asked. */
    judgedBy: (judge: Judge) =>
      Effect.sync(() => {
        approver = judge;
      }),
    /** Has this say what others may have done. */
    letsOthers: (lets: typeof letOthers) =>
      Effect.sync(() => {
        letOthers = lets;
      }),
    /** What happens as that one thinks, each time. */
    whileJudging: (happens: Effect.Effect<void>) =>
      Effect.sync(() => {
        whileJudging = happens;
      }),
    /** What settings say of agents that are not answered. */
    setUnanswered: (next: Unanswered) =>
      Effect.andThen(
        Effect.sync(() => {
          unanswered = next;
        }),
        Effect.andThen(tell("settings"), requests.look),
      ),
    /** Where each secret was used, the first time first. */
    uses,
    call,
    /**
     * Has the agent of a thread want to do this. It waits for as long as nobody answers, but for some minutes at most.
     * `mark` tells the call from others by what a person is not shown of it.
     */
    check: (threadId: ThreadId, action: Intended, mark = MARK) =>
      Effect.flatMap(call, (callId) =>
        access
          .check({ threadId, callId }, action)
          .pipe(
            Effect.provideService(CallMark, Effect.succeed(mark)),
            Effect.result,
            Effect.ensuring(Effect.sync(() => marksOfOver.set(callId, marks.get(threadId) ?? []))),
            Effect.forkChild({ startImmediately: true }),
          ),
      ),
    /** The same of a key that a command of it wants to use. */
    checkKey: (threadId: ThreadId, wanted: KeyWanted) =>
      Effect.flatMap(call, (callId) =>
        Effect.forkChild(access.checkKeyUse({ threadId, callId }, wanted), { startImmediately: true }),
      ),
    /** An access from outside; without limits it is one from before there were any. */
    outsider: (limits: Limits | null, name = "Watchtower") =>
      Effect.sync((): Party => {
        const id = TokenId.make(crypto.randomUUID());
        accesses.set(id, limits);
        return { id, name };
      }),
    changeLimits: ({ id }: Party, limits: Limits) => Effect.sync(() => accesses.set(id, limits)),
    removeAccess: ({ id }: Party) => Effect.sync(() => accesses.delete(id)),
    /** Has these have a hand in what the agent of a thread does from now on, and nobody but the person without any. */
    isWrittenTo: (threadId: ThreadId, ...by: Mark) => Effect.sync(() => marks.set(threadId, by)),
    /** Has these write to a thread whose agent has not read it yet. */
    isWritingTo: (threadId: ThreadId, ...by: Mark) => Effect.sync(() => coming.set(threadId, by)),
    /** These as they are read, begun by the agent of another one. */
    threadsFrom: (ids: ReadonlyArray<ThreadId>, startedBy: ThreadId) =>
      Effect.forEach(ids, (id) =>
        Effect.map(threadHere(id), (thread) => ({
          ...thread,
          startedBy: { threadId: startedBy, callId: CallId.make("start"), isAwaited: false },
        })),
      ),
    /** Has the person give a credential to a thread. */
    give: (threadId: ThreadId, ref: CredentialRef) => given.add(threadId, ref),
    /** Waits until so much is asked in a thread. */
    asked: (threadId: ThreadId, count = 1) =>
      requests.ofThread(threadId).pipe(
        Effect.map((all) => all.filter(({ answer }) => answer === null)),
        waitUntil(`${count} open requests`, (open) => open.length === count),
      ),
    answer: (request: { readonly id: Parameters<typeof requests.answer>[0] } | undefined, answer: Answer) =>
      Effect.fromNullishOr(request).pipe(
        Effect.flatMap(({ id }) => requests.answer(id, answer)),
        Effect.andThen(tell("requests")),
      ),
    /** Has a place say this and nothing else, whatever it said before. */
    say: (holding: Holding, ...lines: ReadonlyArray<Line>) =>
      Effect.andThen(
        Effect.sync(() => {
          const name = `of ${Object.values(holding).join(" ")}`;
          policies = policies
            .filter((one) => one.name !== name)
            .concat({ id: PolicyId.make(name), name, lines, holds: [holding] });
        }),
        tell("policies"),
      ),
    /**
     * The level that a thread has from now on, or without one all that have none of their own. `at` is when the person
     * chose it by hand.
     */
    setLevel: (next: Level, threadId?: ThreadId, at?: number) =>
      Effect.andThen(
        Effect.sync(() => {
          made = [...made.filter(({ id }) => id !== next.id), ...(BUILT_IN.includes(next) ? [] : [next])];
          if (threadId === undefined) {
            level = next;
          } else {
            levels.set(threadId, next.id);
            chosenAt.delete(threadId);
            if (at !== undefined) {
              chosenAt.set(threadId, at);
            }
          }
        }),
        tell("policies"),
      ),
  };
});
export type AccessHere = Effect.Success<ReturnType<typeof makeAccessHere>>;

/** What a check came to: that it may, or what the agent is told. */
export const outcome = (came: Result.Result<unknown, ToolFailure>): string =>
  Result.isSuccess(came) ? "may" : came.failure.message;

/** What it comes to in a thread where nobody is asked. */
export const comesTo = ({ check }: AccessHere, id: ThreadId, action: Intended) =>
  Effect.flatMap(check(id, action), (waiting) => Effect.map(Fiber.join(waiting), outcome));
/** What the person is asked first, who answers so, and what it comes to then. */
export const asking = Effect.fnUntraced(function* (
  { check, asked, answer }: AccessHere,
  id: ThreadId,
  action: Intended,
  how: (request: Request) => Effect.Effect<Answer, unknown> = () => Effect.succeed({ _tag: "Declined" }),
) {
  const waiting = yield* check(id, action);
  const request = yield* Effect.fromNullishOr((yield* asked(id))[0]);
  yield* answer(request, yield* how(request));
  return { request, came: outcome(yield* Fiber.join(waiting)) };
});
