import { Environments } from "@loft/plugin/server/Environments";
import type { HarnessHome } from "@loft/plugin/server/HarnessHome";
import type { HarnessPlace } from "@loft/plugin/server/Harnesses";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Hex from "effect/encoding/Hex";
import * as RcMap from "effect/RcMap";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { isStrange, makeApi } from "./api.ts";
import type { Api, Event } from "./api.ts";
import { passwordOf } from "./SessionRows.ts";
import { beAbout, endServer, startServer } from "./scripts.ts";

/** Why nobody can work with an account now, for a person. */
export class Unreached extends Schema.TaggedError<Unreached>()("Unreached", { reason: Schema.String }) {
  override get message(): string {
    return this.reason;
  }
}

/** The server of an account, for as long as somebody has it. */
export interface HostServer {
  readonly place: HarnessPlace;
  /** That of the account, as a full path. */
  readonly folder: string;
  readonly api: Api;
  /** Tells what happens in a session, and with nothing that something may have been missed; until the scope closes. */
  readonly follow: (session: string, on: (event: Event | undefined) => void) => Effect.Effect<void, never, Scope.Scope>;
  /** It does not answer any more: whoever comes next gets another one. */
  readonly lose: Effect.Effect<void>;
}

const accountOf = ({ environment, folder }: HarnessPlace) => `${environment.id} ${folder}`;
const keyOf = (place: HarnessPlace) => [accountOf(place), place.program ?? place.version ?? ""].join("\n");

/** After so long without a session it ends. A session stays open for a while itself. */
const UNUSED = "5 minutes";
const AGAIN = Schedule.spaced("2 seconds");

export const variablesOf = (folder: string): Readonly<Record<string, string>> => ({
  HOME: `${folder}/home`,
  XDG_DATA_HOME: `${folder}/data`,
  XDG_CONFIG_HOME: `${folder}/config`,
  XDG_STATE_HOME: `${folder}/state`,
  XDG_CACHE_HOME: `${folder}/cache`,
  TMPDIR: `${folder}/tmp`,
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  // What there is for other programs is not read.
  OPENCODE_DISABLE_CLAUDE_CODE: "1",
  // Else it would take what the person's own shell says.
  OPENCODE_CONFIG: "",
  OPENCODE_CONFIG_CONTENT: "",
});

/**
 * Has one server for each account, which runs on its host and outlives Loft's connection: so an answer goes on without
 * Loft, and a call of a tool waits for it. It ends some minutes after its last session, or by itself if Loft stays away.
 */
export const makeHostServers = Effect.fn("makeHostServers")(function* ({ ready, printed }: HarnessHome) {
  const { http, open } = yield* Environments;
  const random = yield* SecureRandom.SecureRandom;
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof passwordOf>>>();
  const places = new Map<string, HarnessPlace>();
  /** By account, the key of the one that was asked for last: with another program, there is another one in its place. */
  const current = new Map<string, string>();
  let isClosing = false;
  /** By account: one is started only once the one before has ended. */
  const locks = new Map<string, Semaphore.Semaphore>();
  const alone = (place: HarnessPlace) => {
    const account = accountOf(place);
    const lock = locks.get(account) ?? Semaphore.makeUnsafe(1);
    locks.set(account, lock);
    return <A, E, R>(effect: Effect.Effect<A, E, R>) => lock.withPermit(effect);
  };

  const start = Effect.fnUntraced(function* (place: HarnessPlace) {
    const { folder, program } = yield* ready(place);
    const made = Hex.encode(yield* random.randomBytes(24));
    const password = yield* Effect.provideContext(passwordOf(accountOf(place), made), services);
    const client = yield* http(place.environment);
    const env = { ...variablesOf(folder), OPENCODE_SERVER_PASSWORD: password };
    const begun = Effect.fnUntraced(function* (isDead: boolean) {
      const { exitCode, text, troubles } = yield* printed(place, startServer(folder, program, isDead), env);
      const [port = "", running = ""] = text.split("\n");
      if (exitCode !== 0 || port === "") {
        return yield* new Unreached({ reason: `OpenCode does not start there: ${troubles}` });
      }
      return { api: makeApi(client, Number(port), password), running };
    });

    let one = yield* begun(false);
    const refused = yield* Effect.flip(one.api.greet).pipe(Effect.option);
    if (Option.isSome(refused)) {
      if (isStrange(refused.value)) {
        return yield* new Unreached({ reason: "Another Loft works with this account now." });
      }
      // The host was started anew, or somebody has ended it.
      one = yield* begun(true);
      yield* Effect.catchTag(
        one.api.greet,
        "ApiFailed",
        () => new Unreached({ reason: "OpenCode isn't responding there." }),
      );
    }
    if (one.running !== program && (yield* Effect.orElseSucceed(one.api.active, () => new Set())).size === 0) {
      // It is of the version before, and has nothing to do.
      yield* printed(place, endServer(folder));
      one = yield* begun(false);
      yield* Effect.catchTag(
        one.api.greet,
        "ApiFailed",
        () => new Unreached({ reason: "OpenCode isn't responding there." }),
      );
    }
    return { api: one.api, folder };
  });

  const servers: RcMap.RcMap<string, HostServer, Unreached> = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (key: string) {
      const place = places.get(key);
      if (place === undefined) {
        return yield* new Unreached({ reason: "The account is gone." });
      }
      const { api, folder } = yield* start(place).pipe(
        alone(place),
        Effect.mapError((error) => (error._tag === "Unreached" ? error : new Unreached({ reason: error.message }))),
      );
      let isLost = false;
      // First here, and so last of all: nothing says any more that Loft is about.
      yield* Effect.addFinalizer(() =>
        // A Loft that stops comes back soon, and what works there goes on. In the place of a lost one there is another.
        isClosing || isLost || current.get(accountOf(place)) !== key
          ? Effect.void
          : printed(place, endServer(folder)).pipe(
              alone(place),
              Effect.ignore({ log: "Info", message: "OpenCode ends by itself" }),
            ),
      );
      const quiet = { stdout: () => {}, stderr: () => {} };
      yield* open(place.environment, { argv: beAbout(folder) }, quiet).pipe(
        Effect.flatMap(({ exited }) => exited),
        Effect.scoped,
        Effect.ignore,
        Effect.repeat(AGAIN),
        Effect.forkScoped,
      );
      const listeners = new Map<string, Set<(event: Event | undefined) => void>>();
      const tell = (session: string | undefined, event: Event | undefined) => {
        for (const [one, all] of listeners) {
          if (session === undefined || session === one) {
            all.forEach((listener) => {
              listener(event);
            });
          }
        }
      };
      yield* api.events.pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => {
            // The first one says that the connection stands. What was before it nobody has heard.
            if (event.type === "server.connected") {
              tell(undefined, undefined);
            } else if (event.data?.sessionID !== undefined) {
              tell(event.data.sessionID, event);
            }
          }),
        ),
        Effect.ignore({ log: "Info", message: "The events of OpenCode ended" }),
        Effect.repeat(AGAIN),
        Effect.forkScoped,
      );
      return {
        place,
        folder,
        api,
        follow: (session, on) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              listeners.set(session, (listeners.get(session) ?? new Set()).add(on));
            }),
            () =>
              Effect.sync(() => {
                listeners.get(session)?.delete(on);
              }),
          ),
        // The next one may be there already, by somebody else who had this one.
        lose: Effect.suspend(() => {
          const isFirst = !isLost;
          isLost = true;
          return isFirst ? RcMap.invalidate(servers, key) : Effect.void;
        }),
      } satisfies HostServer;
    }),
    idleTimeToLive: UNUSED,
  });
  // Closed before them, so that they know.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      isClosing = true;
    }),
  );

  return {
    /** That of an account, which is started if need be. It is kept until the scope closes. */
    of: (place: HarnessPlace): Effect.Effect<HostServer, Unreached, Scope.Scope> =>
      Effect.suspend(() => {
        const [account, key] = [accountOf(place), keyOf(place)];
        const before = current.get(account);
        places.set(key, place);
        current.set(account, key);
        // It would be kept as one that does not start.
        return (before === undefined || before === key ? Effect.void : RcMap.invalidate(servers, before)).pipe(
          Effect.andThen(RcMap.get(servers, key)),
          Effect.tapError(() => RcMap.invalidate(servers, key)),
        );
      }),
  };
});
export type HostServers = Effect.Success<ReturnType<typeof makeHostServers>>;
