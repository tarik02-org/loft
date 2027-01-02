import type { CallId } from "@loft/domain/CallId";
import { askedAnew } from "@loft/database/Moment";
import type { EngineLive, EngineSession, LeaseLost } from "@loft/engine/Engine";
import * as Tool from "@loft/engine/Tool";
import type * as Thread from "@loft/domain/Thread";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Equivalence from "effect/Equivalence";
import { memoize } from "effect/Function";
import type * as Scope from "effect/Scope";

import { LOFT } from "../context/part.ts";
import { makeImages } from "../environments/fileTools.ts";
import { History } from "../history/History.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { makeScripts } from "../scripts/Scripts.ts";
import type { Scripts } from "../scripts/Scripts.ts";
import { Threads } from "../threads/Threads.ts";
import { ASK_TOOL, SPOKEN_ARGUMENTS } from "@loft/domain/OwnTool";
import { commandSlots } from "./bashTool.ts";
import { makePluginCommands } from "./pluginCommands.ts";
import { makeAsides } from "./asides.ts";
import { ownNames } from "./callNames.ts";
import type { CallNames } from "./callNames.ts";
import { makeFolderTool } from "../folders/folderTool.ts";
import { nameOfLeft } from "../threads/outcomes.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { DeveloperMode } from "../updates/DeveloperMode.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { numberOf } from "./heldCall.ts";
import { LeftCalls } from "./LeftCalls.ts";
import type { Bench } from "./LeftCalls.ts";
import type { KeptLease } from "./keptLeases.ts";
import { LiveThreads, NOTHING_LIVE } from "./LiveThreads.ts";
import { makeSeeing } from "./seenImages.ts";
import { makeHolding } from "./holding.ts";
import { Measuring } from "./Measuring.ts";
import type { Recording } from "./recording.ts";
import { LOFT_SET, ownTools } from "./threadContext.ts";
import type { OfferedTools, ThreadContext } from "./threadContext.ts";
import { makeThreadCredentials } from "./threadCredentials.ts";
import { makeThreadEquipment } from "./threadEquipment.ts";
import { makeThreadPlugins } from "./threadPlugins.ts";
import { makeThreadServers } from "./threadServers.ts";
import { makeThreadTools } from "./threadTools.ts";
import { knowing, limited, outlasting } from "./toolGuards.ts";
import { tellUnlisted } from "./unlisted.ts";
import { makeWaitForThreads } from "./waitForThreads.ts";
import { makeNowAndThen } from "./nowAndThen.ts";

const areSame = Arr.makeEquivalence<Tool.Toolset>(Equivalence.strictEqual());

/** What has to be known of the calls of a session before it makes any. */
interface CalledBefore {
  readonly names: CallNames;
  /** Those that an earlier process may have begun. */
  readonly begun: ReadonlySet<CallId>;
}

/** A session that is open, with the record of what its agent has. */
interface Connection extends Pick<EngineSession, "offer"> {
  readonly context: Pick<ThreadContext, "equipped">;
}

interface BenchesOptions {
  readonly leaseOf: (id: Thread.ThreadId) => Effect.Effect<KeptLease, LeaseLost, Scope.Scope>;
  readonly recording: Pick<Recording, "completed" | "noticing">;
}

/** Opens the bench of a thread, in the scope of who needs it. */
export const makeThreadBenches = Effect.fn("makeThreadBenches")(function* ({
  leaseOf,
  recording: { completed, noticing },
}: BenchesOptions) {
  const { forAgent } = yield* KnownSecrets;
  const history = yield* History;
  const leftCalls = yield* LeftCalls;
  const liveThreads = yield* LiveThreads;
  const measuring = yield* Measuring;
  const threads = yield* Threads;
  const events = yield* ThreadEvents;
  const going = yield* GoingCalls;
  const images = yield* makeImages();
  const { isOn: isDeveloperMode } = yield* DeveloperMode;

  /**
   * What the calls of a thread's agent work with: its tools, and all that these have open. It is made for a session, and
   * stays after that for as long as a call goes on that the agent went on without.
   */
  const makeBench = Effect.fn("AgentRunner.bench")(function* (id: Thread.ThreadId) {
    const lease = yield* leaseOf(id);
    const thread = yield* threads.meta(id);
    const { projectId } = thread;
    const folder = yield* makeFolderTool({ id, projectId });
    const credentials = yield* makeThreadCredentials({ id, projectId });
    const servers = yield* makeThreadServers({ id, projectId });
    const refreshTools: Effect.Effect<void> = Effect.suspend(() => Effect.asVoid(offerWith(servers.known)));
    const slots = yield* commandSlots;
    const commands = yield* makePluginCommands(credentials.give, slots);
    const plugins = yield* makeThreadPlugins(thread, refreshTools, commands);
    const seeing = yield* makeSeeing(thread, images);
    const withAsides = makeAsides((tool, input) =>
      Effect.map(folder.asides(tool, input), (lines) => [...lines, ...servers.asides(tool)]),
    );
    let called: CalledBefore = { names: ownNames, begun: new Set() };
    /** While there is none, a session has what there is from the start, or is closed. */
    let connection: Connection | undefined;
    const asRun = (tool: Tool.Tool): Tool.Tool => {
      const ours = calls.hold(
        measuring.watched(id, withAsides(limited(seeing(outlasting(knowing(tool))), forAgent))),
        () => called.begun,
      );
      // What is here, and what may be done, is found out for each call.
      return { ...ours, run: (input, call) => askedAnew(called.names.tool(ours).run(input, call)) };
    };
    // The same toolset for the same one, and the same list for the same ones, so that nothing is installed anew.
    const held = memoize((toolset: Tool.Toolset): Tool.Toolset => ({ ...toolset, tools: toolset.tools.map(asRun) }));
    let last: ReadonlyArray<Tool.Toolset> = [];
    const together = (toolsets: ReadonlyArray<Tool.Toolset>) => {
      const all = toolsets.map(held);
      last = areSame(all, last) ? last : all;
      return last;
    };
    const offerWith = Effect.fnUntraced(function* (inquiry: typeof servers.offer) {
      const ofServers = yield* inquiry;
      const [ofPlugins, ofLoft] = yield* Effect.all([plugins.offer, changing], { concurrency: 2 });
      const offered: ReadonlyArray<OfferedTools> = [
        ...[...rare, ...ofLoft].map((toolset) => ({ source: LOFT, toolset })),
        ...ofServers.toolsets.map((toolset) => ({ source: { kind: "server", name: toolset.name } as const, toolset })),
        ...ofPlugins.flatMap(({ name, toolsets: all }) =>
          all.map((toolset) => ({ source: { kind: "plugin", name } as const, toolset })),
        ),
      ];
      const now = together(offered.map(({ toolset }) => toolset));
      if (connection !== undefined) {
        yield* connection.offer(now);
        yield* connection.context.equipped([ownTools(tools), ...offered]);
      }
      return { servers: ofServers.parts, plugins: ofPlugins };
    });
    const later = yield* FiberHandle.make();
    /** What there is now, which the agent has from its next step on, as it has what comes a little later. */
    yield* Effect.forkScoped(servers.changing(offerWith));
    const offerNow = Effect.tap(offerWith(servers.offer), () => FiberHandle.run(later, servers.later(offerWith)));
    const equipment = yield* makeThreadEquipment({
      thread: { id, projectId },
      refresh: offerNow,
      hear: servers.hear,
    });
    const waiting = outlasting(knowing(yield* makeWaitForThreads({ id, projectId })));
    /** Calls print, and scripts tell of theirs, more often than anybody can read. */
    const { changed, tellBy } = yield* makeNowAndThen();
    const scripts: Scripts = yield* makeScripts({
      threadId: id,
      // What it asks a person is for the agent to think about, and may take longer than a script should. Nor is it the
      // script that is done, and it has a `say` of its own.
      tools: () => [...tools.filter(({ name }) => name !== ASK_TOOL && !SPOKEN_ARGUMENTS.has(name)), waiting, ...last],
      awaitNamed: (code) => servers.named(code, (server) => last.some(({ name }) => name === server), offerWith),
      guard: lease.check,
      changed,
      say: Effect.fnUntraced(function* (callId, text) {
        if ((yield* history.callAt(id, callId)) !== undefined) {
          yield* history.note(id, { _tag: "Assistant", text, thinking: "", toolCalls: [], error: null });
        }
      }),
      handOut: Effect.fnUntraced(function* (callId, emitted) {
        const one = going.find(id, callId);
        const n = one === undefined ? undefined : numberOf(one);
        if (n === undefined) {
          return false;
        }
        yield* threads.handOut(id, { callId, call: nameOfLeft(n) }, emitted);
        return true;
      }),
      handedOut: events.publish({ _tag: "Wakes" }),
    });
    const notice = noticing({ id, projectId });
    const calls: Bench = yield* leftCalls.makeBench({
      threadId: id,
      guard: lease.check,
      lost: Deferred.await(lease.gone),
      completed: (result) => Effect.andThen(notice(result), completed(id, result, scripts)),
      callsOf: scripts.callsOf,
      printed: changed,
    });
    let live: EngineLive = NOTHING_LIVE;
    const show = (told: EngineLive) =>
      Effect.suspend(() => {
        live = told;
        const { isStarting, isSummingUp } = told;
        return liveThreads.told(id, {
          ...scripts.shown(told, calls.printedBy),
          ...(isSummingUp === undefined ? {} : { isSummingUp }),
          ...(isStarting === undefined ? {} : { isStarting }),
        });
      });
    yield* tellBy(Effect.suspend(() => show(live)));
    const asFar = yield* makeHolding(id);
    const {
      always: own,
      forDevelopers,
      image,
    } = yield* makeThreadTools({
      slots,
      thread,
      scripts,
      credentials,
      equipment,
      folder,
      plugins,
      images,
      servers: { ...servers.own, refresh: offerNow },
    });
    const tools: ReadonlyArray<Tool.Tool> = own
      .filter(({ rareFor }) => rareFor === undefined)
      .map((tool) => asRun(asFar(tool)));
    const rare = Tool.withRareApart({
      name: LOFT_SET,
      description: "Loft's own tools that few tasks need",
      tools: own.filter(({ rareFor }) => rareFor !== undefined).map(asFar),
    });
    const ofDevelopers = Tool.withRareApart({
      name: LOFT_SET,
      description: "Loft's own tools for its developers",
      tools: forDevelopers.map(asFar),
    });
    const ofImages = Tool.withRareApart({
      name: LOFT_SET,
      description: "Loft's own tool for images",
      tools: [asFar(image.tool)],
    });
    /** Those that come and go with what a person sets, also in a session that is open. */
    const changing: Effect.Effect<ReadonlyArray<Tool.Toolset>> = Effect.gen(function* () {
      return [...((yield* isDeveloperMode) ? ofDevelopers : []), ...((yield* image.isUseful) ? ofImages : [])];
    });
    const toolsets = together([
      ...rare,
      ...(yield* changing),
      ...(yield* servers.known).toolsets,
      ...(yield* plugins.offer).flatMap((one) => one.toolsets),
    ]);

    return {
      thread,
      lease,
      calls,
      /** Before a session is opened, as it may call at once; each time that this is tried. */
      begin: (before: CalledBefore): void => {
        called = before;
      },
      /** Until the scope closes, the session gets what comes and goes, and its record tells of that. */
      connect: Effect.fnUntraced(function* (to: Connection) {
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            connection = to;
          }),
          () =>
            Effect.sync(() => {
              connection = undefined;
            }),
        );
        // A call of the session may have brought something in since it was opened.
        yield* last === toolsets ? Effect.void : to.offer(last);
      }),
      scripts,
      notice,
      equipment,
      offerNow,
      show,
      tools,
      toolsets,
      /** What the agent is told of those that wait. */
      unlisted: tellUnlisted(rare),
      /** All that there is now. */
      all: () => [...tools, ...last],
    };
  });

  // Those of the runner, once around all of it, so that whatever is made there may ask for any. What opens a bench has a
  // scope of its own, which wins: in that of the runner a connection would outlive the session.
  const services = yield* Effect.context<Exclude<Effect.Services<ReturnType<typeof makeBench>>, Scope.Scope>>();
  return (id: Thread.ThreadId) =>
    Effect.updateContext(makeBench(id), (its: Context.Context<Scope.Scope>) => Context.merge(services, its));
});
export type ThreadBench = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof makeThreadBenches>>>>;
