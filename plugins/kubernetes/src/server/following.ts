import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import type { ClusterApi } from "./api/ClusterApi.ts";
import type { ClusterRefusal } from "./api/refusal.ts";
import { healthOf } from "./health.ts";
import type { KubeObject, Ref } from "./object.ts";

// How something does as time goes by, without what does not last: a state counts once it has held for a while.

const LASTS = Duration.seconds(15);
/** What is still coming, and has not come any nearer for so long, is taken for stuck. Not all kinds say so themselves. */
const STUCK = Duration.minutes(10);
/** Before the next look where one has ended well: a cluster does that every few minutes. */
const AGAIN = Duration.seconds(1);
/** Before it is asked again how one is that has been so for long enough. */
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

const stateOf = (object: KubeObject | "gone", now: number): State => {
  if (object === "gone") {
    return { key: "gone", lasting: { _tag: "Gone" }, after: LASTS };
  }
  const health = healthOf(object, now);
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
};

/** It was read, or a watch says how it is now. */
type Seen = KubeObject | "gone";
/** Told nothing once the cluster is reached again. */
type Trouble = (error: ClusterRefusal | undefined) => Effect.Effect<void>;

/** Where it is not let look, and no try will change that. */
const isFinal = ({ reason }: ClusterRefusal): boolean => reason._tag === "Forbidden" || reason._tag === "Invalid";

/** How it is right now; nothing where the cluster does not say. */
const nowOf = ({ get }: Pick<ClusterApi, "get">, ref: Ref) =>
  get(ref).pipe(
    Effect.catchReason("ClusterRefusal", "Missing", () => Effect.succeed("gone" as const)),
    // `follow` says what is wrong, but it only watches, which may be allowed where this is not.
    Effect.catchTag("ClusterRefusal", (error) => (isFinal(error) ? Effect.fail(error) : Effect.undefined)),
  );

/** Each version of one, as the cluster tells of it: over watches that end, and connections that break. */
const follow = Effect.fnUntraced(function* (
  { get, watch }: Pick<ClusterApi, "get" | "watch">,
  ref: Ref,
  trouble: Trouble,
  versions: Queue.Enqueue<Seen, ClusterRefusal>,
) {
  let version: string | undefined;
  let failures = 0;

  const reached = Effect.suspend(() => {
    failures = 0;
    return trouble(undefined);
  });
  const round = Effect.gen(function* () {
    if (version === undefined) {
      const object = yield* Effect.catchReason(get(ref), "ClusterRefusal", "Missing", () =>
        Effect.succeed("gone" as const),
      );
      version = object === "gone" ? undefined : object.head.resourceVersion;
      yield* Queue.offer(versions, object);
      yield* reached;
    }
    yield* Stream.runForEach(
      Stream.tap(watch(ref, version), () => reached),
      (happened) => {
        switch (happened._tag) {
          case "Still":
            version = happened.resourceVersion;
            return Effect.void;
          case "Gone":
            return Queue.offer(versions, "gone");
          case "There":
            version = happened.object.head.resourceVersion;
            return Queue.offer(versions, happened.object);
        }
      },
    );
  });

  for (;;) {
    const error = yield* Effect.match(round, { onFailure: (one) => one, onSuccess: () => undefined });
    if (error === undefined) {
      yield* Effect.sleep(AGAIN);
    } else if (isFinal(error)) {
      yield* Queue.fail(versions, error);
      return;
    } else if (error.reason._tag === "Expired" || error.reason._tag === "Missing") {
      // What happened in between is lost, so how it is now is read anew.
      version = undefined;
      yield* Effect.sleep(AGAIN);
    } else {
      yield* trouble(error);
      yield* Effect.sleep(PAUSES[Math.min(failures, PAUSES.length - 1)] ?? AGAIN);
      failures += 1;
    }
  }
});

/**
 * Tells what one comes to and stays for a while, each time that it is something else than what was told last. So one that
 * fails, is well for a moment and fails again is told of once. It only ends where Loft may not look.
 */
export const followLasting = Effect.fn("followLasting")(function* (
  api: Pick<ClusterApi, "get" | "watch">,
  ref: Ref,
  trouble: Trouble,
  tell: (lasting: Lasting) => Effect.Effect<void>,
) {
  const versions = yield* Queue.unbounded<Seen, ClusterRefusal>();
  yield* Effect.forkScoped(follow(api, ref, trouble, versions));

  let seen = yield* Queue.take(versions);
  let since = yield* Clock.currentTimeMillis;
  let key: string | undefined;
  let told: string | undefined;
  for (;;) {
    const now = yield* Clock.currentTimeMillis;
    const state = stateOf(seen, now);
    if (state.key !== key) {
      key = state.key;
      since = now;
    }
    const left = since + Duration.toMillis(state.after) - now;
    if (told !== key && left <= 0) {
      // The connection may be gone without a word, so what was heard last is no news by itself.
      const current = yield* nowOf(api, ref);
      if (current === undefined) {
        seen = yield* Effect.timeoutOrElse(Queue.take(versions), {
          duration: UNSEEN,
          orElse: () => Effect.succeed(seen),
        });
        continue;
      }
      const confirmed = stateOf(current, now);
      if (confirmed.key !== key) {
        seen = current;
        continue;
      }
      told = key;
      yield* tell(confirmed.lasting);
    }
    const next = Queue.take(versions);
    const before = seen;
    seen =
      told === key
        ? yield* next
        : yield* Effect.timeoutOrElse(next, { duration: left, orElse: () => Effect.succeed(before) });
  }
}, Effect.scoped);
