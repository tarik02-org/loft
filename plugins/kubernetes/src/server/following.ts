import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import type { ClusterApi, Happened } from "./api/ClusterApi.ts";
import { isFinal } from "./api/refusal.ts";
import type { ClusterRefusal } from "./api/refusal.ts";
import { healthOf } from "./health.ts";
import type { Ref } from "./object.ts";

// How something does as time goes by, without what does not last: a state counts once it has held for a while.

const LASTS = Duration.seconds(15);
/** What is still coming, and has not come any nearer for so long, is taken for stuck. Not all kinds say so themselves. */
const STUCK = Duration.minutes(10);
/** Before the next look where one has ended well: a cluster does that every few minutes. */
const AGAIN = Duration.seconds(1);
/** Before it is asked again how one is, where the cluster did not say. */
const UNSEEN = Duration.seconds(5);
/** Between two tries to reach a cluster. */
const PAUSES = [1, 2, 5, 15, 30, 60].map((seconds) => Duration.seconds(seconds));

/** What one has come to, and has been for a while. */
export type Lasting =
  | { readonly _tag: "Ready" }
  | { readonly _tag: "Failed"; readonly reason: string; readonly message: string }
  | { readonly _tag: "Gone" };

interface State {
  /** The same as long as nothing has changed. */
  readonly key: string;
  /** What it is once it has been so for that long. */
  readonly lasting: Lasting;
  readonly after: Duration.Duration;
}

/** It was read, or a watch says how it is now. */
type Seen = Extract<Happened, { readonly _tag: "There" | "Gone" }>;

const stateOf = Effect.fnUntraced(function* (seen: Seen): Effect.fn.Return<State> {
  if (seen._tag === "Gone") {
    return { key: "gone", lasting: { _tag: "Gone" }, after: LASTS };
  }
  const health = healthOf(seen.object, yield* Clock.currentTimeMillis);
  switch (health._tag) {
    // One that does not say how it does is there, and that is all there is to wait for.
    case "Ready":
    case "Unknown":
      return { key: "ready", lasting: { _tag: "Ready" }, after: LASTS };
    case "Failed":
      return {
        key: `failed ${health.reason}`,
        lasting: { _tag: "Failed", reason: health.reason, message: health.message },
        after: LASTS,
      };
    case "Progressing":
      return {
        key: `progressing ${health.reason} ${health.message}`,
        lasting: {
          _tag: "Failed",
          reason: "Stuck",
          message: `Nothing has changed for ${Duration.toMinutes(STUCK)} minutes. ${health.message}`.trim(),
        },
        after: STUCK,
      };
  }
});

const isSame = (one: State, other: State): boolean => one.key === other.key;

type Api = Pick<ClusterApi, "get" | "watch">;
/** Told nothing once the cluster is reached again. */
type Trouble = (error: ClusterRefusal | undefined) => Effect.Effect<void>;

const readNow = ({ get }: Api, ref: Ref): Effect.Effect<Seen, ClusterRefusal> =>
  get(ref).pipe(
    Effect.map((object): Seen => ({ _tag: "There", object })),
    Effect.catchReason("ClusterRefusal", "Missing", () => Effect.succeed<Seen>({ _tag: "Gone" })),
  );

/** Each version of one, as the cluster tells of it: over watches that end, and connections that break. */
const follow = Effect.fnUntraced(function* (
  api: Api,
  ref: Ref,
  trouble: Trouble,
  versions: Queue.Enqueue<Seen>,
): Effect.fn.Return<never, ClusterRefusal> {
  /** From which the next watch goes on. Without one, what happened before it is lost, and how it is now is read anew. */
  let version: string | undefined;
  let failures = 0;

  const reached = Effect.suspend(() => {
    failures = 0;
    return trouble(undefined);
  });
  const see = (seen: Seen) => {
    version = seen._tag === "Gone" ? version : seen.object.head.resourceVersion;
    return Queue.offer(versions, seen);
  };
  const round = Effect.gen(function* () {
    if (version === undefined) {
      yield* see(yield* readNow(api, ref));
      yield* reached;
    }
    yield* api.watch(ref, version).pipe(
      Stream.tap(() => reached),
      Stream.runForEach((happened) => {
        switch (happened._tag) {
          case "Still":
            version = happened.resourceVersion;
            return Effect.void;
          case "Gone":
          case "There":
            return see(happened);
        }
      }),
    );
    return AGAIN;
  });

  for (;;) {
    const pause = yield* Effect.catchTag(round, "ClusterRefusal", (error) =>
      Effect.gen(function* () {
        if (isFinal(error)) {
          return yield* error;
        }
        if (error.reason._tag === "Expired" || error.reason._tag === "Missing") {
          version = undefined;
          return AGAIN;
        }
        yield* trouble(error);
        failures += 1;
        return PAUSES[Math.min(failures, PAUSES.length) - 1] ?? AGAIN;
      }),
    );
    yield* Effect.sleep(pause);
  }
});

/** What one is once it has been the same for long enough: what it was at first, or what it has become meanwhile. */
const settled = (api: Api, ref: Ref, state: State): Effect.Effect<State, ClusterRefusal> =>
  // The connection may be gone without a word, so what was heard last is no news by itself.
  readNow(api, ref).pipe(
    // `follow` says what is wrong, but it only watches, which may be allowed where this is not.
    Effect.retry({ while: (error) => !isFinal(error), schedule: Schedule.spaced(UNSEEN) }),
    Effect.flatMap(stateOf),
    Effect.delay(state.after),
    Effect.filterOrElse(
      (now) => isSame(now, state),
      (now) => settled(api, ref, now),
    ),
  );

/**
 * Tells what one comes to and stays for a while, each time that it is something else than what was told last. So one that
 * fails, is well for a moment and fails again is told of once. It only ends where Loft may not look.
 */
export const followLasting = (
  api: Api,
  ref: Ref,
  trouble: Trouble,
  tell: (lasting: Lasting) => Effect.Effect<void>,
): Effect.Effect<void, ClusterRefusal> =>
  Stream.callback<Seen, ClusterRefusal>((versions) => follow(api, ref, trouble, versions)).pipe(
    Stream.mapEffect(stateOf),
    Stream.changesWith(isSame),
    Stream.switchMap((state) => Stream.fromEffect(settled(api, ref, state))),
    Stream.changesWith(isSame),
    Stream.runForEach(({ lasting }) => tell(lasting)),
    Effect.withSpan("followLasting"),
  );
