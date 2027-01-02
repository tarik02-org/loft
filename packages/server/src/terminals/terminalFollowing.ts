import { throughOutages } from "@loft/database/statements";
import { asked, orDieAway } from "@loft/database/Store";
import type * as Environment from "@loft/domain/Environment";
import type * as Terminal from "@loft/domain/Terminal";
import { ENVIRONMENTS } from "@loft/domain/TurnedOff";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Stream from "effect/Stream";

import { sameTarget } from "../environments/EnvironmentConnections.ts";
import { Catalog } from "../catalog/Catalog.ts";
import type { Given } from "../credentials/given.ts";
import { EnvironmentTerminals, TerminalGone } from "../environments/EnvironmentTerminals.ts";
import { wasClosed, wasCut } from "../environments/failures.ts";
import { OWN_SERVER } from "../environments/ownServer.ts";
import { TurnedOff } from "../equipment/TurnedOff.ts";
import { Machines } from "../machines/Machines.ts";
import type { TerminalGiven } from "./terminalGiven.ts";
import type { TerminalHolds } from "./terminalHolds.ts";
import type { TerminalOutput } from "./terminalOutput.ts";
import { makeTerminalOwnership } from "./terminalOwnership.ts";
import { recordTerminal } from "./terminalRecording.ts";
import { makeTerminalSessions } from "./terminalSessions.ts";
import { TerminalStore } from "./TerminalStore.ts";
import type { StoredTerminal } from "./TerminalStore.ts";

/** Stands in what a command printed, as an agent takes an empty answer for the truth. */
const DOUBT = "\r\n[Loft may have lost some of what this printed]\r\n";

/** How long the end of a command waits until what was made for its keys is gone. */
const CLEARED_WITHIN = Duration.seconds(10);

/** The exit code of what an environment has killed. */
const KILLED = 137;

/** Whether the time is over that a plugin gave its command. */
export const isOverdue = ({ operation }: Pick<StoredTerminal, "operation">) =>
  Effect.map(
    Clock.currentTimeMillis,
    (now) => operation !== null && operation.deadline !== null && now >= operation.deadline,
  );

/** What is known of a command whose connection went before its environment had said that it began. */
interface Begun {
  /** It is looked for as one that has. */
  mayRun: boolean;
  /**
   * Loft closed the connection, as to put a sandbox to sleep. Whoever waits is told as of one that runs, so it is not begun
   * later.
   */
  isOnlySought: boolean;
}

/** Follows terminals in their environments for as long as they run: keeps what they print, and passes on what is typed. */
export const makeTerminalFollowing = Effect.fn("makeTerminalFollowing")(function* (
  output: TerminalOutput,
  givens: TerminalGiven,
  holds: TerminalHolds,
) {
  const store = yield* TerminalStore;
  const catalog = yield* Catalog;
  const terminals = yield* EnvironmentTerminals;
  const machines = yield* Machines;
  const turnedOff = yield* TurnedOff;
  const sessions = makeTerminalSessions();
  const followers = yield* FiberMap.make<Terminal.TerminalId>();

  const find = (id: Terminal.TerminalId) => orDieAway(asked(store.get(id)));
  const environmentOf = ({ environmentId }: StoredTerminal) =>
    environmentId === null ? Effect.succeed(OWN_SERVER) : Effect.orDie(catalog.environment(environmentId));
  const endOf = (id: Terminal.TerminalId) => orDieAway(asked(store.endOf(id)));
  /** Its environment does not have it any more. What hides its secrets goes last, when nobody follows it any more. */
  const lose = Effect.fnUntraced(function* (id: Terminal.TerminalId) {
    const row = yield* find(id);
    if (row === undefined) {
      return;
    }
    if (row.operation !== null) {
      yield* output.endOperation(id, "lost", null);
      return;
    }
    yield* output.end(id, "lost", null);
    yield* givens.forget(id);
  });

  // The other follower may have committed its claim but not yet heard back or become visible to ptyList.
  const reconcile = Effect.fnUntraced(function* (
    id: Terminal.TerminalId,
    environment: Environment.Environment,
    deadline: number | null,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const remaining = Math.max(0, Math.min(5000, deadline === null ? 5000 : deadline - now));
    const look = Effect.gen(function* () {
      const current = yield* find(id);
      if (current?.state !== "running") {
        return yield* new TerminalGone();
      }
      return current.keptId ?? (yield* terminals.find(environment, id));
    });
    const retry = Effect.gen(function* () {
      for (;;) {
        const found = yield* look;
        if (found !== undefined) {
          return found;
        }
        yield* Effect.sleep("250 millis");
      }
    });
    return yield* retry.pipe(
      Effect.timeoutOrElse({ duration: Duration.millis(remaining), orElse: () => new TerminalGone() }),
    );
  });

  /** The terminal in its environment: the one started before, or a new one if it never was. */
  const reach = Effect.fnUntraced(function* (
    row: StoredTerminal,
    environment: Environment.Environment,
    env: Given["env"],
    onOutput: (bytes: Uint8Array, offset: number) => void,
    begun: Begun,
  ) {
    let keptId = row.keptId ?? (yield* terminals.find(environment, row.id));
    if (keptId === undefined) {
      if (row.operation !== null) {
        const { deadline } = row.operation;
        if (yield* isOverdue(row)) {
          return yield* new TerminalGone();
        }
        if (!(yield* orDieAway(asked(store.claimLaunch(row.id, holds.server))))) {
          keptId = yield* reconcile(row.id, environment, deadline);
        }
      } else if (begun.isOnlySought) {
        return yield* new TerminalGone();
      }
    }
    const remote =
      keptId === undefined
        ? yield* terminals
            .start(environment, {
              tag: row.id,
              once: row.operation !== null,
              cwd: row.cwd,
              command: row.command,
              shell: row.shell,
              readsInput: row.readsInput,
              env,
              onOutput,
            })
            .pipe(
              Effect.tapError((error) =>
                Effect.sync(() => {
                  begun.mayRun ||= wasCut(error);
                  begun.isOnlySought ||= wasClosed(error);
                }),
              ),
            )
        : yield* terminals.attach(environment, {
            tag: row.id,
            command: row.command,
            keptId,
            from: yield* endOf(row.id),
            onOutput,
          });
    if (row.operation === null) {
      yield* orDieAway(asked(store.change(row.id, { keptId: remote.keptId })));
    } else if (!(yield* orDieAway(asked(store.updateOperation(row.id, holds.server, { keptId: remote.keptId }))))) {
      if ((yield* find(row.id))?.state !== "running") {
        yield* Effect.ignore(terminals.kill(environment, remote.keptId), {
          log: "Warn",
          message: "Could not close a late terminal",
        });
      }
      return undefined;
    }
    return remote;
  });

  /** Keeps what a terminal prints until it ends. */
  const follow = Effect.fn("Terminals.follow")(function* (
    id: Terminal.TerminalId,
    started: Deferred.Deferred<void, Environment.EnvironmentUnavailable>,
    begun: Begun,
  ) {
    yield* sessions.expect(id);
    const row = yield* find(id);
    if (row === undefined) {
      return;
    }
    if (row.operation !== null && row.state !== "running") {
      return;
    }
    if (row.isLog) {
      // Whoever wrote there is gone with its server.
      return yield* output.end(id, "exited", null);
    }
    const environment = yield* environmentOf(row);
    if (row.operation !== null && !sameTarget(row.operation.target, environment.target)) {
      return yield* new TerminalGone();
    }
    const given = yield* givens.of(row);
    /** Whoever ran the command sees only that `ssh` was refused. */
    const refused = new Set<string>();
    const recording = yield* recordTerminal(output, id, given);
    const { env, clear } = yield* givens.equip(row, environment, given, {
      onRefused: (why) => {
        refused.add(why);
      },
      hide: recording.hide,
    });
    const remote = yield* reach(row, environment, env, recording.take, begun).pipe(
      Effect.onInterrupt(() =>
        Effect.gen(function* () {
          if (row.operation !== null && row.keptId === null && (yield* find(id))?.state !== "running") {
            const late = yield* terminals.find(environment, id);
            if (late !== undefined) {
              yield* terminals.kill(environment, late);
            }
          }
        }).pipe(Effect.ignore({ log: "Warn", message: "Could not close an interrupted late terminal" })),
      ),
    );
    if (remote === undefined) {
      return;
    }
    // It could not be reached before its time was over. One that has ended by itself meanwhile keeps its exit code.
    const isTooLate = (yield* isOverdue(row)) && (yield* terminals.running(environment)).has(remote.keptId);
    if (isTooLate) {
      yield* sessions.end(id);
    }
    // A command stopped during suspend could not be reached until now. Still collect its masked output and clear keys.
    if (isTooLate || (environment.target._tag === "Made" && row.state !== "running")) {
      yield* terminals.kill(environment, remote.keptId);
    }
    yield* sessions.attach(id, { remote, on: environment });
    yield* Deferred.succeed(started, undefined);
    const { exitCode, output: came } = yield* remote.exited;
    // The terminal of a command stays for a while after its own end, which it has told then.
    const isKilled = isTooLate && (came !== "whole" || exitCode === KILLED);
    yield* recording.finish;
    const say = Effect.fnUntraced(function* (text: string) {
      yield* output.keep(id, { bytes: new TextEncoder().encode(text), offset: yield* endOf(id) });
    });
    if (row.callId !== null && !sessions.isEnded(id)) {
      const isDoubtful = came === "cut" || (came === "unknown" && (yield* output.text(id)).trim() === "");
      yield* isDoubtful ? say(DOUBT) : Effect.void;
    }
    if (refused.size > 0) {
      yield* say([...refused].map((why) => `\r\n[Loft: ${why}]\r\n`).join(""));
    }
    // Whoever goes on after the command finds nothing of it. It is forgotten only then, or a restart would leave it there.
    const clearing = yield* clear.pipe(
      Effect.ignore({ log: "Debug", message: "What was made for the keys of a command is still in its environment" }),
      Effect.forkChild,
    );
    yield* Effect.timeoutOption(Fiber.await(clearing), CLEARED_WITHIN);
    if (row.operation === null) {
      yield* givens.forget(id);
      yield* output.end(id, "exited", exitCode);
    } else if (!(yield* output.endOperation(id, "exited", isKilled ? null : exitCode))) {
      return;
    }
    yield* sessions.forget(id);
    yield* Effect.ignore(terminals.kill(environment, remote.keptId), {
      log: "Debug",
      message: "A terminal that ended is still in its environment",
    });
    yield* Fiber.join(clearing);
  }, Effect.scoped);

  /** Until the environment may answer again. One that sleeps is left alone, and what does not live through that is lost. */
  const pause = Effect.fnUntraced(function* (id: Terminal.TerminalId, { reason }: Environment.EnvironmentUnavailable) {
    const row = yield* find(id);
    if (row === undefined) {
      return yield* new TerminalGone();
    }
    const environment = yield* environmentOf(row);
    // A computer that was removed does not come back either, nor does what ran on a server that is turned off.
    if (reason._tag === "Gone" || (reason._tag === "TurnedOff" && environment.target._tag === "Local")) {
      return yield* new TerminalGone();
    }
    if (reason._tag === "TurnedOff") {
      // It goes on over there, and is followed again from where that was left.
      return yield* turnedOff.changes.pipe(
        Stream.filterEffect(() =>
          Effect.map(turnedOff.has({ page: ENVIRONMENTS, row: environment.id }), (isOff) => !isOff),
        ),
        Stream.take(1),
        Stream.runDrain,
      );
    }
    if (reason._tag !== "Asleep" && reason._tag !== "Waking") {
      yield* Effect.raceFirst(Effect.sleep(Duration.seconds(5)), machines.slept(environment));
    }
    if (!(yield* machines.rested(environment))) {
      return yield* new TerminalGone();
    }
    return undefined;
  });

  /** Until it ends, again after a lost connection. */
  const followToEnd = (
    id: Terminal.TerminalId,
    started: Deferred.Deferred<void, Environment.EnvironmentUnavailable>,
  ) => {
    const begun: Begun = { mayRun: false, isOnlySought: false };
    const once = Effect.flatMap(holds.isStillHere(id), (isOurs) => (isOurs ? follow(id, started, begun) : Effect.void));
    // Once more from the last output that was stored, if the database was away.
    return throughOutages(once).pipe(
      Effect.onExit(() => sessions.giveUp(id)),
      Effect.tapErrorTag("EnvironmentUnavailable", (error) =>
        Effect.andThen(
          Effect.suspend(() =>
            begun.isOnlySought
              ? Deferred.succeed(started, undefined)
              : begun.mayRun
                ? Effect.void
                : Deferred.fail(started, error),
          ),
          throughOutages(pause(id, error)),
        ),
      ),
      Effect.retry({ while: (error) => error._tag === "EnvironmentUnavailable" }),
      Effect.catchTag("TerminalGone", () => lose(id)),
    );
  };

  /** Follows it in the background, unless another server does. */
  const followOn = Effect.fnUntraced(function* (id: Terminal.TerminalId) {
    const started = yield* Deferred.make<void, Environment.EnvironmentUnavailable>();
    if (!(yield* FiberMap.has(followers, id))) {
      yield* sessions.expect(id);
    }
    yield* FiberMap.run(
      followers,
      id,
      throughOutages(holds.take(id)).pipe(
        Effect.flatMap((isOurs) => (isOurs ? followToEnd(id, started) : Effect.void)),
        Effect.scoped,
        Effect.ensuring(sessions.giveUp(id)),
        Effect.ensuring(Deferred.succeed(started, undefined)),
      ),
      { onlyIfMissing: true },
    );
    return started;
  });

  /** Nobody here follows it from then on. What is on its way to its environment has arrived there by the end of this. */
  const leave = (id: Terminal.TerminalId) => Effect.andThen(FiberMap.remove(followers, id), holds.drop(id));

  /**
   * Gives up one that could not be reached as it began, though it may run there. Lost before it is left: else another
   * server would take it up, and have nothing by then to hide its secrets with.
   */
  const abandon = Effect.fnUntraced(function* (id: Terminal.TerminalId) {
    yield* lose(id);
    yield* leave(id);
  });

  /** The name of one that still runs: of what has ended by itself nobody says that it was killed. */
  const findRunning = Effect.fnUntraced(function* (environment: Environment.Environment, id: Terminal.TerminalId) {
    const keptId = yield* terminals.find(environment, id);
    return keptId !== undefined && (yield* terminals.running(environment)).has(keptId) ? keptId : undefined;
  });

  const kill = Effect.fnUntraced(function* (id: Terminal.TerminalId) {
    const row = yield* find(id);
    if (row === undefined) {
      return;
    }
    const environment = yield* environmentOf(row);
    if (row.operation !== null) {
      const isSame = sameTarget(row.operation.target, environment.target);
      // A server that stopped as the command began has not stored its name. Nobody launches it once its time is over, so
      // it is looked for first. One that can't be looked for now is ended as it is followed.
      const keptId =
        row.keptId ?? (isSame && (yield* isOverdue(row)) ? yield* findRunning(environment, id) : undefined);
      if (!isSame || keptId === undefined) {
        yield* output.endOperation(id, "lost", null, true);
        if (isSame) {
          const found = yield* terminals.find(environment, id);
          if (found !== undefined) {
            yield* terminals.kill(environment, found);
          }
        }
        return false;
      }
      yield* sessions.end(id);
      yield* terminals.kill(environment, keptId);
      yield* output.endOperation(id, "exited", null, true);
      return true;
    }
    if (row.keptId !== null) {
      yield* sessions.end(id);
      return yield* terminals.kill(environment, row.keptId);
    }
    // Ended before it is left, or somebody else would take it up, and nobody is to start it any more.
    yield* output.end(id, "exited", null);
    yield* leave(id);
    if (row.isLog) {
      return;
    }
    const keptId = yield* terminals.find(environment, id);
    return keptId === undefined ? undefined : yield* terminals.kill(environment, keptId);
  });

  const { takeOver } = yield* makeTerminalOwnership(holds, {
    follow: (id) => Effect.as(followOn(id), { reached: sessions.reached(id) }),
    unfollow: (id) => FiberMap.remove(followers, id),
  });

  return {
    /** Answers with what is done once it was reached for the first time, or could not be. Never for one that is followed. */
    start: followOn,
    reached: sessions.reached,
    /** The size that this server has given it, for as long as it follows it. */
    size: (id: Terminal.TerminalId) => sessions.attached(id)?.size,
    leave,
    kill,
    abandon,
    write: (id: Terminal.TerminalId, input: Terminal.TerminalInput) =>
      Effect.gen(function* () {
        yield* sessions.reached(id);
        if (!holds.isHere(id)) {
          yield* takeOver(id);
        }
        const open = sessions.attached(id);
        if (open === undefined) {
          return false;
        }
        const { remote, on } = open;
        yield* input._tag === "Input"
          ? Effect.andThen(remote.write(input.data), machines.touch(on))
          : Effect.andThen(
              remote.resize(input.cols, input.rows),
              sessions.resized(id, { cols: input.cols, rows: input.rows }),
            );
        return true;
      }),
  };
});
export type TerminalFollowing = Effect.Success<ReturnType<typeof makeTerminalFollowing>>;
