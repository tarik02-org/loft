import { asked, orDieAway } from "@loft/database/Store";
import { shellTitle } from "@loft/domain/CommandShell";
import type * as Environment from "@loft/domain/Environment";
import { NotFound } from "@loft/domain/error";
import { FolderProblem } from "@loft/domain/ProjectFolder";
import * as Terminal from "@loft/domain/Terminal";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Deferred from "effect/Deferred";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { EnvironmentShells } from "../environments/EnvironmentShells.ts";
import { Folders } from "../folders/Folders.ts";
import type { Begin } from "../folders/Folders.ts";
import { idFrom } from "../idFrom.ts";
import { Machines } from "../machines/Machines.ts";
import { makeCommandRun } from "./commandRun.ts";
import { makeTerminalFollowing } from "./terminalFollowing.ts";
import { makeTerminalGiven } from "./terminalGiven.ts";
import { makeTerminalLog } from "./terminalLog.ts";
import { makeTerminalHolds } from "./terminalHolds.ts";
import { makeTerminalOutput } from "./terminalOutput.ts";
import { makeTerminalState } from "./terminalState.ts";
import { KnownHostsLive } from "../environments/KnownHostsLive.ts";
import { Terminals } from "./Terminals.ts";
import type { OpenOptions, OwnProgram } from "./Terminals.ts";
import { TerminalStore } from "./TerminalStore.ts";
import type { StoredTerminal } from "./TerminalStore.ts";
import { TerminalStoreLive } from "./TerminalStoreLive.ts";

/** What everybody may know of one. Of those in no project, only who opened them knows. */
const shown = ({
  cwd: _cwd,
  command: _command,
  keptId: _keptId,
  operation: _operation,
  sealed: _sealed,
  isLog: _isLog,
  shell: _shell,
  readsInput: _readsInput,
  environmentId,
  projectId,
  ...terminal
}: StoredTerminal): ReadonlyArray<Terminal.Terminal> =>
  environmentId === null || projectId === null ? [] : [{ ...terminal, environmentId, projectId }];

export const makeTerminals = Effect.fn("makeTerminals")(function* () {
  const store = yield* TerminalStore;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const files = yield* EnvironmentFiles;
  const machines = yield* Machines;
  const folders = yield* Folders;
  const shells = yield* EnvironmentShells;
  const holds = yield* makeTerminalHolds();
  const output = yield* makeTerminalOutput(holds);
  const givens = yield* makeTerminalGiven();
  const following = yield* makeTerminalFollowing(output, givens, holds);
  /** Those that agents have typed into. After a restart a silent one is taken to wait for the person again. */
  const driven = new Set<Terminal.TerminalId>();
  const { size, hidesInput, isAtWork } = yield* makeTerminalState(following);
  const run = yield* makeCommandRun(output, givens, holds, following, driven, hidesInput);

  const get = Effect.fnUntraced(function* (id: Terminal.TerminalId) {
    const terminal = yield* asked(store.get(id));
    const [known] = terminal === undefined ? [] : shown(terminal);
    return known ?? (yield* new NotFound({ entity: "Terminal", id }));
  }, orDieAway);

  const forget = (id: Terminal.TerminalId) => Effect.andThen(following.leave(id), orDieAway(asked(store.remove(id))));
  /** A person waits for it, so one that cannot start now is forgotten instead of tried again. */
  const startFor = (id: Terminal.TerminalId) =>
    Effect.flatMap(following.start(id), Deferred.await).pipe(Effect.tapError(() => forget(id)));
  const ownRow = (id: Terminal.TerminalId) =>
    Effect.map(orDieAway(asked(store.get(id))), (row) => (row?.projectId === null ? row : undefined));
  const aloneOf = (environmentId: Environment.EnvironmentId) =>
    Effect.map(Effect.provideService(idFrom(`alone ${environmentId}`), Digest.Digest, digest), (id) =>
      Terminal.TerminalId.make(id),
    );
  const closeOwn = Effect.fn("Terminals.closeOwn")(function* (id: Terminal.TerminalId) {
    const row = yield* ownRow(id);
    if (row === undefined) {
      return;
    }
    yield* row.state === "running"
      ? Effect.ignore(following.kill(id), { log: "Warn", message: "A program in no project was not ended" })
      : Effect.void;
    yield* forget(id);
  });

  /** Has a shell begin in a folder. One that is not there is said, and not silently taken for the home folder. */
  const beginIn = Effect.fnUntraced(function* (
    id: Terminal.TerminalId,
    environment: Environment.Environment,
    from: Begin,
  ) {
    const found = yield* files
      .entry(environment, from.path)
      .pipe(
        Effect.catchTag("FileFailed", ({ message }) =>
          Effect.fail(new FolderProblem({ detail: `The folder ${from.path} can't be read: ${message}` })),
        ),
      );
    if (found?.kind !== "directory") {
      return yield* new FolderProblem({ detail: `The folder ${from.path} no longer exists` });
    }
    yield* orDieAway(asked(store.change(id, { cwd: from.path })));
    return undefined;
  });

  const beginWith = Effect.fnUntraced(function* (
    id: Terminal.TerminalId,
    environment: Environment.Environment,
    choice: string,
  ) {
    const { path } = yield* shells.named(environment, choice);
    yield* orDieAway(asked(store.change(id, { shell: path })));
  });

  const hasRun: Terminals["Service"]["hasRun"] = Effect.fn("Terminals.hasRun")(function* (threadId, callId) {
    return (yield* orDieAway(asked(store.ofCall(threadId, callId)))) !== undefined;
  });

  const text = Effect.fn("Terminals.text")(output.text);

  const closeAll: Terminals["Service"]["closeAll"] = Effect.fn("Terminals.closeAll")(function* (projectId) {
    const open = (yield* asked(store.ofProject(projectId))).filter(({ state }) => state === "running");
    yield* Effect.forEach(open, ({ id }) => Effect.andThen(Effect.ignore(following.kill(id)), following.leave(id)), {
      concurrency: "unbounded",
      discard: true,
    });
  }, orDieAway);

  const commands: Terminals["Service"]["commands"] = Effect.fn("Terminals.commands")((thread) =>
    Effect.map(orDieAway(asked(store.ofThread(thread.id))), (all) =>
      all.filter(({ callId }) => callId !== null).flatMap(shown),
    ),
  );

  const runningIn: Terminals["Service"]["runningIn"] = Effect.fn("Terminals.runningIn")((id) =>
    orDieAway(asked(store.runningIn(id))),
  );

  const shellsInTerminals: Terminals["Service"]["shells"] = Effect.fn("Terminals.shells")((projectId) =>
    Effect.map(orDieAway(asked(store.ofProject(projectId))), (all) =>
      all.filter(({ callId }) => callId === null).flatMap(shown),
    ),
  );

  const open: Terminals["Service"]["open"] = Effect.fn("Terminals.open")(function* (
    projectId,
    environment,
    options: OpenOptions = {},
  ) {
    const { folder, shell, newId } = options;
    const from = folder === undefined ? yield* folders.begin(projectId, environment) : { ...folder, isOfProject: true };
    const place = from?.isOfProject === true ? PosixPath.name(from.path) || from.path : environment.name;
    const chosen = shell ?? environment.shell;
    const id = Terminal.TerminalId.make(newId ?? (yield* random.uuidV4()));
    yield* holds.add({
      id,
      environmentId: environment.id,
      projectId,
      threadId: null,
      callId: null,
      // Which one it is would not be seen otherwise.
      title: shell === undefined ? place : `${shellTitle(shell)} in ${place}`,
      command: null,
      shell: null,
      readsInput: true,
      cwd: null,
      sealed: null,
      isLog: false,
    });
    yield* machines.use(environment).pipe(
      Effect.andThen(from === undefined ? Effect.void : beginIn(id, environment, from)),
      Effect.andThen(chosen === undefined ? Effect.void : beginWith(id, environment, chosen)),
      Effect.tapError(() => forget(id)),
      Effect.andThen(startFor(id)),
      Effect.scoped,
    );
    return yield* Effect.orDie(get(id));
  }, orDieAway);

  const openAlone: Terminals["Service"]["openAlone"] = Effect.fn("Terminals.openAlone")(function* (environment) {
    const id = yield* aloneOf(environment.id);
    yield* machines.use(environment).pipe(
      Effect.andThen(
        Effect.gen(function* () {
          if ((yield* ownRow(id))?.state === "running") {
            return;
          }
          yield* closeOwn(id);
          yield* holds.add({
            id,
            environmentId: environment.id,
            projectId: null,
            threadId: null,
            callId: null,
            title: environment.name,
            command: null,
            shell: null,
            readsInput: true,
            cwd: null,
            sealed: null,
            isLog: false,
          });
          yield* (environment.shell === undefined ? Effect.void : beginWith(id, environment, environment.shell)).pipe(
            Effect.tapError(() => forget(id)),
            Effect.andThen(startFor(id)),
          );
        }),
      ),
      Effect.scoped,
    );
    return id;
  }, orDieAway);

  const closeAlone: Terminals["Service"]["closeAlone"] = Effect.fn("Terminals.closeAlone")(function* (environmentId) {
    const id = yield* aloneOf(environmentId);
    const row = yield* ownRow(id);
    if (row === undefined) {
      return;
    }
    if (row.state === "running") {
      yield* following.kill(id);
    }
    yield* forget(id);
  }, orDieAway);

  const openOwn = Effect.fn("Terminals.openOwn")(function* ({ id, title, command, environment }: OwnProgram) {
    const plain = { shell: null, readsInput: true, cwd: null, sealed: null, isLog: false };
    const ofNobody = { projectId: null, threadId: null, callId: null };
    yield* holds.add({ id, title, command, environmentId: environment?.id ?? null, ...plain, ...ofNobody });
    yield* startFor(id);
  });

  const own: Terminals["Service"]["own"] = Effect.fn("Terminals.own")(function* (id) {
    const row = yield* ownRow(id);
    return row && { state: row.state, exitCode: row.exitCode };
  });

  const log = yield* makeTerminalLog(output, holds);

  const write = following.write;

  const type: Terminals["Service"]["type"] = Effect.fn("Terminals.type")((id, data) =>
    Effect.suspend(() => {
      driven.add(id);
      return following.write(id, { _tag: "Input", data });
    }),
  );

  const close: Terminals["Service"]["close"] = Effect.fn("Terminals.close")(function* (id) {
    const terminal = yield* get(id);
    if (terminal.state === "running") {
      const kill = following.kill(id);
      // Not worth waking an environment for: a shell that lives through its sleep is one that nobody uses.
      yield* terminal.callId === null
        ? kill.pipe(
            Effect.catchReasons("EnvironmentUnavailable", {
              Asleep: () => Effect.void,
              Waking: () => Effect.void,
              Gone: () => Effect.void,
              TurnedOff: () => Effect.void,
            }),
          )
        : kill;
    }
    if (terminal.callId === null) {
      yield* forget(id);
    }
  }, orDieAway);

  const watch = output.watch;

  return Terminals.of({
    get,
    hasRun,
    text,
    closeAll,
    commands,
    runningIn,
    shells: shellsInTerminals,
    open,
    openAlone,
    closeAlone,
    openOwn,
    own,
    closeOwn,
    run,
    log,
    write,
    type,
    size,
    hidesInput,
    isAtWork,
    close,
    watch,
  });
});

export const TerminalsLive = Layer.effect(Terminals, makeTerminals()).pipe(
  Layer.provide(Layer.merge(TerminalStoreLive, KnownHostsLive)),
);
