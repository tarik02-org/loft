import { ask } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import { Environments } from "@loft/plugin/server/Environments";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { ApertureProblem, Browser, BrowserId, ServerId } from "../Browser.ts";
import { Browsers } from "./Browsers.ts";
import { BrowserStore } from "./BrowserStore.ts";
import { Ports } from "./Ports.ts";
import { isHere } from "./routing.ts";
import type { SessionRouting } from "./sessionRouting.ts";
import { attachTunnel } from "./tunnel/attach.ts";
import { Ways } from "./Ways.ts";

/** How long a tunnel stays after an agent has used its browser and nobody watches it. */
const STAYS = Duration.toMillis(Duration.minutes(10));
const LOOKS = Duration.seconds(20);
/** A server that has not said for so long that it holds a tunnel does so no more. */
const LEASE = Duration.minutes(1);
/** How long an agent waits for a tunnel. */
const PATIENCE = Duration.seconds(10);
/** Until it is tried again after a break. */
const AGAIN = Duration.seconds(3);

interface Held {
  readonly serverId: ServerId;
  watchers: number;
  usedAt: number;
  /** Whether it is attached, or why it cannot be. */
  ready: Deferred.Deferred<void, ApertureProblem>;
}

/** Holds the tunnels of browsers that somebody uses: each by one server at a time. */
export const makeHolding = Effect.fn("makeHolding")(function* ({ routeOurs }: SessionRouting) {
  const store = yield* BrowserStore;
  const browsers = yield* Browsers;
  const ports = yield* Ports;
  const environments = yield* Environments;
  const ways = yield* Ways;
  /** This server. */
  const me = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  const holding = yield* FiberMap.make<BrowserId>();
  const all = new Map<BrowserId, Held>();
  const unable = new Set<ServerId>();

  /** Whether this server holds the tunnel of a browser now, and goes on to. */
  const isMine = (id: BrowserId) => ask(store.holdTunnel(id, me, LEASE));

  // Even if the lease has to expire by itself, the local waiters must be released.
  const letGo = (id: BrowserId) => Effect.catchTag(store.letTunnelGo(id, me), "SqlError", () => Effect.void);

  /** One that a person attached may have a tunnel of theirs, which ours would end: only once it is to reach something. */
  const hasUse = Effect.fnUntraced(function* ({ id, isMade, projectId }: Browser) {
    if ((yield* ways.ofBrowser(id)).length > 0) {
      return true;
    }
    if ((yield* environments.ofProject(projectId)).all.length === 0) {
      return false;
    }
    return isMade || (yield* ports.ofProject(projectId)).some((one) => one.ports.some(({ isOpen }) => isOpen));
  });

  const isUsed = Effect.fnUntraced(function* (id: BrowserId) {
    const held = all.get(id);
    return held !== undefined && (held.watchers > 0 || (yield* Clock.currentTimeMillis) - held.usedAt < STAYS);
  });

  /** Holds the tunnel until the browser sleeps, or nobody uses it any more. */
  const hold = Effect.fnUntraced(
    function* (browser: Browser, held: Held) {
      const { id } = browser;
      const attach = Effect.gen(function* () {
        const routes = yield* browsers.awake(browser);
        if (routes === null) {
          return undefined;
        }
        yield* routeOurs(browser);
        return yield* attachTunnel(
          routes,
          (host, port) => (isHere(host) ? ports : ways).connect(browser, host, port),
          Effect.suspend(() => {
            unable.delete(browser.serverId);
            return Deferred.succeed(held.ready, undefined);
          }),
        );
      });
      const holdOn = attach.pipe(
        Effect.tapError((error) => Effect.logDebug("A tunnel to a browser ended", { browser: id, error })),
        // Its sessions take none, or the token is not good: neither gets better by itself.
        Effect.retry({ while: ({ reason }) => reason._tag === "Unavailable", schedule: Schedule.spaced(AGAIN) }),
      );
      const untilUnused = Effect.sleep(LOOKS).pipe(
        Effect.andThen(Effect.all([isUsed(id), throughOutages(isMine(id))])),
        Effect.repeat({ while: ([used, mine]) => used && mine }),
        Effect.asVoid,
      );
      yield* Effect.raceFirst(holdOn, untilUnused);
    },
    (effect, { id, serverId }, held) =>
      effect.pipe(
        Effect.catchTag("ApertureProblem", (problem) =>
          Effect.suspend(() => {
            if (problem.reason._tag === "Forbidden") {
              unable.add(serverId);
            }
            return Deferred.fail(held.ready, problem);
          }),
        ),
        Effect.catchDefect((defect) => Effect.logError("A tunnel to a browser was not held", { browser: id, defect })),
        Effect.ensuring(
          Effect.andThen(
            letGo(id),
            Effect.sync(() => {
              // Whoever still waits need not: the browser sleeps, or another server has it.
              Deferred.doneUnsafe(held.ready, Effect.void);
              held.ready = Deferred.makeUnsafe();
            }),
          ),
        ),
      ),
  );

  const turnedOff = yield* TurnedOff;
  // Whoever goes on watching has it held again once it is on.
  yield* turnedOff.changes.pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* () {
        for (const [id, { serverId }] of all) {
          yield* (yield* turnedOff.has(serverId)) ? FiberMap.remove(holding, id) : Effect.void;
        }
      }),
    ),
    Effect.forkScoped,
  );

  const heldOf = ({ id, serverId }: Browser): Held => {
    const held = all.get(id) ?? { serverId, watchers: 0, usedAt: 0, ready: Deferred.makeUnsafe() };
    all.set(id, held);
    return held;
  };
  /** Has this server hold it, unless one does. */
  const begin = Effect.fnUntraced(function* (browser: Browser) {
    const { id } = browser;
    const held = heldOf(browser);
    if (yield* FiberMap.has(holding, id)) {
      return held;
    }
    if (!(yield* hasUse(browser)) || !(yield* isMine(id))) {
      return undefined;
    }
    yield* FiberMap.run(holding, id, hold(browser, held), { onlyIfMissing: true });
    return held;
  });

  return {
    unable: Effect.sync(() => [...unable]),
    hasUse,
    /** Has it held if somebody uses it. */
    beginIfUsed: Effect.fnUntraced(function* (browser: Browser) {
      yield* (yield* isUsed(browser.id)) ? begin(browser) : Effect.void;
    }),
    use: Effect.fn("Tunnels.use")(function* (browser: Browser) {
      heldOf(browser).usedAt = yield* Clock.currentTimeMillis;
      const held = yield* begin(browser);
      if (held !== undefined) {
        yield* Effect.asVoid(Effect.timeoutOption(Deferred.await(held.ready), PATIENCE));
      }
    }),
    watch: Effect.fn("Tunnels.watch")(function* (browser: Browser) {
      const held = heldOf(browser);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          held.watchers += 1;
        }),
        () =>
          Effect.sync(() => {
            held.watchers -= 1;
          }),
      );
      // It may sleep when somebody opens it, and wake some moments later.
      yield* begin(browser).pipe(Effect.repeat(Schedule.spaced(LOOKS)), Effect.forkScoped);
    }),
    end: Effect.fnUntraced(function* (id: BrowserId) {
      yield* FiberMap.remove(holding, id);
      all.delete(id);
    }),
  };
});
