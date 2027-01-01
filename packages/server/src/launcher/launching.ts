import * as Config from "effect/Config";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import { isOwnBuild } from "@loft/domain/Update";
import { BESIDE, FromServer, GiveOver, HARD_RESTARTABLE, NOT_ALONE, RESTARTABLE } from "../site/launching.ts";
import { BESIDE_ANOTHER, TO_CLOSE } from "../stopPatience.ts";
import type { Desk, Wanted } from "./desk.ts";
import type { Version, Versions } from "./versions.ts";

/** So long a version may take until it answers. */
const WELL_WITHIN = Duration.minutes(2);
/** It is on trial for this time after that: if it ends by itself, the last one that has lasted is started again. */
const TRIED_FOR = Duration.minutes(10);
const AFTER_TERM = Duration.seconds(10);

export type Signal = "SIGINT" | "SIGKILL" | "SIGTERM";
/** Starts a file with Node.js, and is told what it says and the code that it ends with. */
export type StartServer = (
  file: string,
  env: Readonly<Record<string, string>>,
  heard: { readonly hear: (message: unknown) => void; readonly end: (code: number) => void },
) => {
  readonly tell: (message: typeof GiveOver.Type) => void;
  readonly kill: (signal: Signal) => void;
  /** The last that it has printed, once it has ended. */
  readonly log: Effect.Effect<string>;
};

interface Server {
  readonly version: Version;
  readonly tell: (message: typeof GiveOver.Type) => void;
  readonly kill: (signal: Signal) => void;
  readonly log: Effect.Effect<string>;
  readonly well: Deferred.Deferred<void>;
  readonly ended: Deferred.Deferred<number>;
}

/** Of one that runs: that it has ended, that another one is wanted, that it has lasted for long enough, or is alone. */
type News =
  | { readonly code: number }
  | { readonly wants: Wanted }
  | { readonly hasLasted: true }
  | { readonly isAlone: true };

interface Running {
  readonly server: Server;
  /** The last version that has lasted, for as long as this one is on trial: it comes back if this one ends. */
  readonly instead: Version | undefined;
}

const isFromServer = Schema.is(FromServer);

/**
 * Has a server run, and puts another version in its place when that is wanted. Answers with the code to end with, once
 * the server has ended, or all have after a signal.
 */
export const launching = Effect.fn("launching")(function* ({
  start,
  versions,
  signals,
  desk: { wanted, waiting, now: shown },
  onLasted = () => Effect.void,
}: {
  readonly start: StartServer;
  readonly versions: Versions;
  readonly signals: Queue.Dequeue<Signal>;
  readonly desk: Desk;
  /** Does something once a version has lasted, and is what is started from now on. */
  readonly onLasted?: (version: Version) => Effect.Effect<void>;
}) {
  const running = new Set<Server>();
  const canHardRestart = yield* Config.Boolean("LOFT_HARD_RESTART").pipe(Config.withDefault(false));
  const hardRestart = yield* Deferred.make<void>();

  const launchOne = (version: Version, isBeside: boolean) =>
    Effect.sync((): Server => {
      const well = Deferred.makeUnsafe<void>();
      const ended = Deferred.makeUnsafe<number>();
      const { tell, kill, log } = start(
        version.file,
        {
          ...version.env,
          [BESIDE]: String(isBeside),
          [RESTARTABLE]: "true",
          [HARD_RESTARTABLE]: String(canHardRestart),
        },
        {
          hear: (message) => {
            if (!isFromServer(message)) {
              return;
            }
            if (message._tag === "Well") {
              Deferred.doneUnsafe(well, Effect.void);
            } else if (message._tag === "HardRestart") {
              if (canHardRestart) {
                Deferred.doneUnsafe(hardRestart, Effect.void);
              }
            } else {
              waiting.add(message.version);
              Queue.offerUnsafe(wanted, { name: message.version, onlyIfNewer: false, from: server });
            }
          },
          end: (code) => {
            running.delete(server);
            Deferred.doneUnsafe(ended, Effect.succeed(code));
          },
        },
      );
      const server = { version, tell, kill, log, well, ended };
      running.add(server);
      return server;
    });

  const launch = (version: Version) => launchOne(version, false);

  /** Nothing once it is well. Else the code that it ended with, or why it is no use to wait. */
  const outcome = ({ well, ended }: Server) =>
    Effect.raceFirst(Deferred.await(well), Deferred.await(ended)).pipe(
      Effect.timeoutOrElse({ duration: WELL_WITHIN, orElse: () => Effect.succeed("late" as const) }),
    );
  const giveUp = Effect.fnUntraced(function* (server: Server, how: number | "late") {
    const why = how === "late" ? "It didn't start within two minutes" : `It ended with code ${how}`;
    yield* Effect.logWarning(`Loft ${server.version.name} did not get well, and the version before goes on`, { why });
    server.kill("SIGKILL");
    yield* Deferred.await(server.ended);
    yield* versions.failed(server.version, why, yield* server.log);
  });

  const endOld = Effect.fnUntraced(function* (server: Server) {
    const ended = Deferred.await(server.ended);
    if (Option.isSome(yield* Effect.timeoutOption(ended, Duration.sum(BESIDE_ANOTHER, TO_CLOSE)))) {
      return;
    }
    yield* Effect.logWarning(`Loft ${server.version.name} did not end after giving over`);
    server.kill("SIGTERM");
    if (Option.isNone(yield* Effect.timeoutOption(ended, AFTER_TERM))) {
      server.kill("SIGKILL");
    }
  });

  /** What there is after another version was to take the place of this one. */
  const change = Effect.fn("change")(function* ({ server: before, instead }: Running, name: string) {
    const version = versions.at(name, before.version);
    let next = yield* launchOne(version, true);
    let came = yield* outcome(next);
    if (came === NOT_ALONE) {
      before.kill("SIGTERM");
      yield* Deferred.await(before.ended);
      next = yield* launch(version);
      came = yield* outcome(next);
    } else if (came === undefined) {
      before.tell(GiveOver.make({}));
      yield* Effect.forkDetach(endOld(before), { startImmediately: true });
    }
    if (came !== undefined) {
      // One that ends only after this has ended as at any other time.
      const isThere = running.has(before);
      yield* giveUp(next, came);
      return { server: isThere ? before : yield* launch(before.version), instead };
    }
    return { server: next, instead: instead ?? before.version };
  });
  /** It may still have an answer to finish, and there are never three. */
  const othersEnded = (server: Server) =>
    Effect.suspend(() =>
      Effect.forEach(
        [...running].filter((one) => one !== server),
        ({ ended }) => Deferred.await(ended),
        { discard: true },
      ),
    );

  /** A server reads from its folder until it ends, such as the sandbox of each script that it begins or goes on with. */
  const isNeeded = (name: string) => waiting.has(name) || [...running].some(({ version }) => version.name === name);

  const serve = Effect.fnUntraced(function* (first: Server) {
    let now: Running = { server: first, instead: undefined };
    let isTidy = true;
    for (;;) {
      const { server, instead } = now;
      yield* Ref.set(shown, {
        version: server.version,
        isWell: Effect.map(Deferred.poll(server.well), Option.isSome),
        isOnTrial: instead !== undefined,
      });
      const news = yield* Effect.raceAllFirst<Effect.Effect<News>>([
        Effect.map(Deferred.await(server.ended), (code) => ({ code })),
        ...(isTidy ? [] : [Effect.as(othersEnded(server), { isAlone: true as const })]),
        // Also while it is on trial: whoever wants another one has found out how this one does.
        Effect.map(Effect.andThen(othersEnded(server), Queue.take(wanted)), (wants) => ({ wants })),
        ...(instead === undefined ? [] : [Effect.as(Effect.sleep(TRIED_FOR), { hasLasted: true as const })]),
      ]);
      if ("wants" in news) {
        const { name, onlyIfNewer, from } = news.wants;
        waiting.delete(name);
        const isLeft =
          (name === server.version.name && from !== server) ||
          (onlyIfNewer && isOwnBuild(server.version.name)) ||
          (onlyIfNewer && !(yield* versions.isNewer(versions.at(name, server.version), server.version)));
        now = isLeft ? now : yield* change(now, name);
      } else if ("hasLasted" in news) {
        yield* versions.choose(server.version);
        yield* onLasted(server.version);
        yield* versions.tidy(server.version, isNeeded);
        isTidy = false;
        now = { server, instead: undefined };
      } else if ("isAlone" in news) {
        yield* versions.tidy(server.version, isNeeded);
        isTidy = true;
      } else if (instead === undefined) {
        return news.code;
      } else {
        yield* giveUp(server, news.code);
        now = { server: yield* launch(instead), instead: undefined };
      }
    }
  });

  /** Passes on this signal, and all that come after it, until no server is left. */
  const stopping = Effect.fnUntraced(function* (first: Signal) {
    const all = [...running];
    const passOn = (signal: Signal) =>
      Effect.sync(() => {
        for (const { kill } of running) {
          kill(signal);
        }
      });
    const codes = yield* Effect.raceFirst(
      Effect.forEach(all, ({ ended }) => Deferred.await(ended), { concurrency: "unbounded" }),
      Effect.andThen(passOn(first), Effect.forever(Effect.flatMap(Queue.take(signals), passOn))),
    );
    return Math.max(0, ...codes);
  });

  const fiber = yield* Effect.forkChild(Effect.flatMap(Effect.flatMap(versions.first, launch), serve));
  const next = yield* Effect.raceFirst(
    Fiber.join(fiber),
    Effect.raceFirst(Queue.take(signals), Deferred.await(hardRestart)),
  );
  if (typeof next === "number") {
    return next;
  }
  // Or it would start another one for those that end now.
  yield* Fiber.interrupt(fiber);
  const last = yield* Ref.get(shown);
  if (
    versions.keepsNewer &&
    last?.isOnTrial === true &&
    !isOwnBuild(last.version.name) &&
    running.size === 1 &&
    (yield* last.isWell)
  ) {
    // A computer is turned off at any time. The one before may not know the database any more that this one has converted.
    yield* versions.choose(last.version);
  }
  if (next !== undefined) {
    return yield* stopping(next);
  }
  yield* Effect.timeoutOption(stopping("SIGTERM"), AFTER_TERM);
  for (const server of running) {
    server.kill("SIGKILL");
  }
  // NodeRuntime exits even if a server left a pipe open, and supervisors also restart on failure.
  return 1;
});
