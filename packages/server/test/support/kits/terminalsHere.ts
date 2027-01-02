import { RemoteError } from "@earendil-works/pi-env";
import { CallId } from "@loft/domain/CallId";
import type { Environment } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { threadOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import type { InsteadOfLogin } from "@loft/plugin/server/Tools";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import * as NodeRsaKeys from "../../../src/adapters/NodeRsaKeys.ts";
import { commandSlots, makeBashTool } from "../../../src/agent/bashTool.ts";
import type { Place } from "../../../src/agent/Places.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { Changes } from "../../../src/changes/Changes.ts";
import type { OwnSignal } from "../../../src/changes/Changes.ts";
import type { Given } from "../../../src/credentials/given.ts";
import { KeyLeaves } from "../../../src/credentials/KeyLeaves.ts";
import type { KeyLeave, KeyWish } from "../../../src/credentials/KeyLeaves.ts";
import { BroughtProgramLive } from "../../../src/environments/BroughtProgramLive.ts";
import { EnvironmentPortsLive } from "../../../src/environments/EnvironmentPortsLive.ts";
import { EnvironmentTerminals } from "../../../src/environments/EnvironmentTerminals.ts";
import type { RemoteTerminal } from "../../../src/environments/EnvironmentTerminals.ts";
import { makeEnvironmentTerminals } from "../../../src/environments/EnvironmentTerminalsLive.ts";
import { unconnected } from "../../../src/environments/failures.ts";
import { KeyForwardingLive } from "../../../src/environments/KeyForwardingLive.ts";
import { KnownHostsLive } from "../../../src/environments/KnownHostsLive.ts";
import { Folders } from "../../../src/folders/Folders.ts";
import type { Begin } from "../../../src/folders/Folders.ts";
import { StoppingLive } from "../../../src/site/Stopping.ts";
import { usesByHost } from "../../../src/terminals/gitLogins.ts";
import { Terminals } from "../../../src/terminals/Terminals.ts";
import { makeTerminals } from "../../../src/terminals/TerminalsLive.ts";
import { makeTerminalRows, terminalStoreTest } from "../../../src/terminals/TerminalStoreTest.ts";
import { projectIn } from "../threads.ts";
import { MachinesPlace, machinesServer } from "./machinesHere.ts";

type Decide = (wish: KeyWish) => KeyLeave;
const always: Decide = () => ({ isAllowed: true });

/** As an environment does on a busy host: it answers with the size before for a moment after it was given another. */
const slowlySized = (remote: RemoteTerminal): RemoteTerminal => ({
  ...remote,
  resize: (cols, rows) => remote.resize(cols, rows).pipe(Effect.delay("500 millis"), Effect.forkDetach, Effect.asVoid),
});
type Point = "before" | "after" | "find";
/** `isCut` is asked at each start, once the command runs, whether the connection goes before that is known here. */
const environmentTerminals = (isCut: () => boolean, barrier: (when: Point) => Effect.Effect<void>) =>
  Layer.effect(
    EnvironmentTerminals,
    Effect.map(makeEnvironmentTerminals(), (real) => ({
      ...real,
      start: (environment, options) =>
        Effect.andThen(barrier("before"), real.start(environment, options)).pipe(
          Effect.tap(() => barrier("after")),
          Effect.filterOrFail(
            () => !isCut(),
            () =>
              unconnected(environment)(new RemoteError({ code: "unknown", message: "Connection closed", lost: true })),
          ),
          Effect.map(slowlySized),
        ),
      find: (environment, tag) => Effect.andThen(barrier("find"), real.find(environment, tag)),
      attach: (environment, options) => Effect.map(real.attach(environment, options), slowlySized),
    })),
  );

const makePlace = Effect.gen(function* () {
  const said = yield* PubSub.unbounded<{ readonly by: string; readonly signal: OwnSignal }>();
  const rows = makeTerminalRows();
  /** Where shells of a project begin. */
  const begins = new Map<ProjectId, Begin>();
  const asked: Array<KeyWish> = [];
  let leave = always;
  let isNextCut = false;
  let stop: { when: Point; reached: Deferred.Deferred<void>; resume: Deferred.Deferred<void> } | undefined;
  const barrier = (when: Point) =>
    Effect.suspend(() => {
      if (stop?.when !== when) {
        return Effect.void;
      }
      const { reached, resume } = stop;
      stop = undefined;
      return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(resume));
    });
  const stopAt = (when: Point) =>
    Effect.map(Deferred.make<void>(), (reached) => {
      const resume = Deferred.makeUnsafe<void>();
      stop = { when, reached, resume };
      return { reached: Deferred.await(reached), resume: Deferred.succeed(resume, undefined) };
    });
  /** What a server hears of the others. */
  const ChangesHere = Layer.sync(Changes, () => {
    const server = crypto.randomUUID();
    const others = Effect.map(PubSub.subscribe(said), (heard) => ({
      next: Effect.repeat(PubSub.take(heard), { until: ({ by }) => by !== server }).pipe(
        Effect.map(({ signal }) => signal),
      ),
    }));
    return Changes.of({
      server,
      ownListeners: Effect.succeed(0),
      signal: (signal) => Effect.asVoid(PubSub.publish(said, { by: server, signal })),
      signals: others,
      tell: () => Effect.void,
      topics: Stream.never,
      threads: Stream.never,
      turns: Stream.never,
      watch: () => Effect.void,
      tellOf: () => Effect.void,
    });
  });
  return {
    rows,
    begins,
    asked,
    stopAtStart: (when: "before" | "after") => stopAt(when),
    /** At the next look for a command by its tag. */
    stopAtFind: Effect.suspend(() => stopAt("find")),
    /** The connection goes as the next command begins. */
    cutNextStart: Effect.sync(() => {
      isNextCut = true;
    }),
    /** What somebody says to each use of a key from now on. */
    decide: (by: Decide) =>
      Effect.sync(() => {
        leave = by;
      }),
    server: Layer.effect(Terminals, makeTerminals()).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          terminalStoreTest(rows),
          ChangesHere,
          EnvironmentPortsLive,
          environmentTerminals(() => {
            const isCut = isNextCut;
            isNextCut = false;
            return isCut;
          }, barrier),
          Layer.provide(KeyForwardingLive, BroughtProgramLive),
          KnownHostsLive,
          StoppingLive,
          NodeRsaKeys.layer,
          Layer.mock(Folders, { begin: (id) => Effect.sync(() => begins.get(id)) }),
          Layer.mock(KeyLeaves, {
            ask: (wish) =>
              Effect.sync(() => {
                asked.push(wish);
                return leave(wish);
              }),
          }),
        ),
      ),
      Layer.provideMerge(machinesServer),
    ),
  };
});
class Kept extends Context.Service<Kept, Effect.Success<typeof makePlace>>()("@loft/server/test/TerminalsPlace") {}

/** Where terminals and machines are kept, for tests that start and stop servers there, with `inTerminals`. */
export const TerminalsPlace = Layer.provideMerge(Layer.effect(Kept, makePlace), MachinesPlace);
const serverHere = Layer.unwrap(Effect.map(Kept, ({ server }) => server));
/**
 * Terminals without a server of Loft: the service as it is, over rows in memory, on this computer and in the machines of
 * `machinery.ts`. What runs in them really runs.
 */
export const TerminalsHere = Layer.provideMerge(serverHere, TerminalsPlace);

/** Another server in the same place, until the scope closes. */
export const anotherTerminals = Layer.build(Layer.fresh(serverHere));
/** Has a server of its own do this, which stops as it ends. */
export const inTerminals = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.scoped(Effect.flatMap(anotherTerminals, (server) => Effect.provideContext(effect, server)));
/** What the tables would say, and who was asked for the use of keys. */
export const keptHere = Effect.map(Kept, ({ server: _server, ...rest }) => rest);

let names = 0;
/** A folder of a test, which outlives the servers that it starts. */
export const folderHere = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "loft-local-" }));
});
/** This computer under a name of its own, with that folder for the test: commands start in the real home folder. */
export const localIn = Effect.fnUntraced(function* (cwd: string) {
  const name = `local-${(names += 1)}`;
  const target = { _tag: "Local" } as const;
  return { ...(yield* (yield* Catalog).createEnvironment({ name, target, zones: NO_ZONE })), cwd };
});
export const localHere = Effect.flatMap(folderHere, localIn);

const unused = Effect.die(new Error("Nobody asks for it here"));
interface Ran {
  readonly timeout?: number;
  readonly cwd?: string;
  readonly interactive?: boolean;
  /** Of a call that runs again, the one that it was. */
  readonly callId?: string;
  /** Whether the server's end leaves the command running. */
  readonly isLeft?: boolean;
  readonly given?: Given;
  /** What the agent has in the place of logins for Git. */
  readonly uses?: ReadonlyArray<InsteadOfLogin>;
}
let calls = 0;
/** The agent of a new thread, with the tool that runs its commands. */
export const agentHere = Effect.fnUntraced(function* (known?: {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
}) {
  const terminals = yield* Terminals;
  const { id, projectId } = known ?? {
    id: ThreadId.make(crypto.randomUUID()),
    projectId: (yield* projectIn(null)).id,
  };
  const thread = threadOf(id, { projectId });
  const run = Effect.fnUntraced(function* (environment: Environment, command: string, how: Ran = {}) {
    const { callId = `call-${(calls += 1)}`, isLeft = false, given, uses = [], ...input } = how;
    const place: Place = {
      name: environment.name,
      isWholeComputer: false,
      canBeUsed: Effect.void,
      copies: "bySize",
      gives: ["agent", "environment"],
      begun: (call) => terminals.hasRun(id, call),
      run: (asked, call) => terminals.run({ ...asked, given: given ?? asked.given, thread, environment, ...call }),
      look: () => unused,
      open: unused,
      openFile: () => unused,
      writeFile: () => unused,
      filesAt: () => unused,
      makeExecutable: () => unused,
    };
    const bash = makeBashTool({
      slots: yield* commandSlots,
      placeOf: () => Effect.succeed(place),
      keep: (path) => Effect.succeed(`in ${path}`),
      give: () => unused,
      commitsFor: () => Effect.undefined,
      insteadOfLogin: Effect.succeed(usesByHost(uses)),
    });
    const call = { callId: CallId.make(callId), resumes: () => isLeft };
    const { output, isError } = yield* Tool.answerOf(bash, { command, ...input }, call);
    return { ...output, isError };
  });
  return { thread, projectId, run };
});
