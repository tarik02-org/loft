import type { Environment } from "@loft/domain/Environment";
import { withVitals } from "@loft/domain/Vitals";
import type { SeenVitals, Vitals } from "@loft/domain/Vitals";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { Catalog } from "../catalog/Catalog.ts";
import { ComputerLinks } from "../environments/ComputerLinks.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { measuring, readVitals } from "../environments/readVitals.ts";
import { Folders } from "../folders/Folders.ts";
import { EnvironmentVitals } from "./EnvironmentVitals.ts";

/** While somebody looks. */
const LOOKED_AT = Duration.seconds(5);
const ELSE = Duration.minutes(3);
/** One that could not be measured is left alone for so long. */
const AFTER_FAILURE = Duration.minutes(1);
const PATIENCE = Duration.seconds(10);
/** An agent does not wait longer than this for it, and takes what is no older. */
const FOR_AGENTS = Duration.seconds(5);
const PRINTS = { cwd: "~", timeout: PATIENCE, maxSize: 200_000 };

export const makeEnvironmentVitals = Effect.fn("makeEnvironmentVitals")(function* () {
  const catalog = yield* Catalog;
  const connections = yield* EnvironmentConnections;
  const folders = yield* Folders;
  const links = yield* ComputerLinks;
  const programs = yield* EnvironmentPrograms;
  const providers = yield* EnvironmentProviders;

  const known = new Map<string, SeenVitals>();
  const failedAt = new Map<string, number>();
  const news = yield* PubSub.unbounded<SeenVitals>();
  const measured = yield* FiberMap.make<string>();
  let followers = 0;
  const isFollowed = yield* Latch.make();

  const note = Effect.fnUntraced(function* (of: string, vitals: Vitals) {
    const at = yield* Clock.currentTimeMillis;
    const seen: SeenVitals = { of, at, vitals, hour: withVitals(known.get(of)?.hour ?? [], at, vitals) };
    known.set(of, seen);
    yield* PubSub.publish(news, seen);
  });

  /** Nothing where there is no connection that may be used, or its system says nothing. */
  const inside = Effect.fnUntraced(function* (environment: Environment, mayConnect: boolean) {
    if (environment.target._tag === "Computer") {
      return yield* links.measure(environment.id);
    }
    if (!mayConnect && !(yield* connections.isOpen(environment))) {
      return undefined;
    }
    const worked = yield* folders.known(environment.id);
    return readVitals((yield* programs.print(environment, measuring(worked.map(({ path }) => path)), PRINTS)).text);
  });

  const measure = Effect.fnUntraced(function* <E>(of: string, look: Effect.Effect<Vitals | undefined, E>) {
    const failed = failedAt.get(of);
    if (failed !== undefined && (yield* Clock.currentTimeMillis) - failed < Duration.toMillis(AFTER_FAILURE)) {
      return;
    }
    failedAt.delete(of);
    const noteFailure = Effect.map(Clock.currentTimeMillis, (at) => {
      failedAt.set(of, at);
    });
    yield* look.pipe(
      Effect.timeout(PATIENCE),
      Effect.flatMap((vitals) => (vitals === undefined ? Effect.void : note(of, vitals))),
      // It is asleep, away or not trusted, which is said where that matters.
      // BOUNDARY: All failed probes back off, including timeouts. Connection errors are reported by the connection itself.
      Effect.catch(() => noteFailure),
    );
  });
  /** One that takes long holds up no other, and is not asked twice at a time. */
  const begin = <E>(of: string, look: Effect.Effect<Vitals | undefined, E>) =>
    FiberMap.run(measured, of, measure(of, look), { onlyIfMissing: true });

  const round = Effect.gen(function* () {
    const isLookedAt = followers > 0;
    const environments = (yield* catalog.environments).filter(({ isTurnedOff }) => isTurnedOff !== true);
    const makers = yield* providers.all;
    const there = new Set<string>([...environments, ...makers].map(({ id }) => id));
    for (const of of known.keys()) {
      if (!there.has(of)) {
        known.delete(of);
      }
    }
    yield* Effect.forEach(environments, (environment) => begin(environment.id, inside(environment, isLookedAt)), {
      discard: true,
    });
    yield* Effect.forEach(makers, ({ id, measure: look }) => (look === undefined ? Effect.void : begin(id, look)), {
      discard: true,
    });
    return isLookedAt ? LOOKED_AT : ELSE;
  });
  yield* keepLooking({
    round,
    news: Effect.suspend(() => (followers > 0 ? Effect.never : isFollowed.await)),
    broken: "How environments do was not measured",
    afterBroken: ELSE,
  }).pipe(Effect.forkScoped);

  const following = Effect.acquireRelease(
    Effect.suspend(() => {
      followers += 1;
      return isFollowed.open;
    }),
    () =>
      Effect.suspend(() => {
        followers -= 1;
        return followers === 0 ? isFollowed.close : Effect.void;
      }),
  );

  const follow = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(news);
      yield* following;
      return Stream.concat(
        Stream.succeed([...known.values()]),
        Stream.map(Stream.fromSubscription(subscription), (seen) => [seen]),
      );
    }),
  );

  const of = Effect.fn("EnvironmentVitals.of")(function* (environment: Environment) {
    const { id } = environment;
    const at = known.get(id)?.at ?? 0;
    if (environment.isTurnedOff !== true && (yield* Clock.currentTimeMillis) - at > Duration.toMillis(FOR_AGENTS)) {
      yield* Effect.timeoutOption(measure(id, inside(environment, false)), FOR_AGENTS);
    }
    return known.get(id);
  });

  return EnvironmentVitals.of({ follow, of });
});

export const EnvironmentVitalsLive = Layer.effect(EnvironmentVitals, makeEnvironmentVitals());
