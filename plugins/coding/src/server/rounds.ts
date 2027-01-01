import { ask } from "@loft/database/Store";
import { isOutage, throughOutages } from "@loft/database/statements";
import type { ThreadId } from "@loft/domain/Thread";
import { Self } from "@loft/plugin/Self";
import { STATUSES } from "@loft/plugin/statuses";
import { Threads } from "@loft/plugin/server/Threads";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import type { LinkId } from "../Link.ts";
import { itemKey } from "../contract/Forge.ts";
import type { AccountId, ItemRef } from "../contract/Forge.ts";
import { Accounts } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";
import { LinkStore } from "./LinkStore.ts";
import type { Pace, WatchedLink } from "./LinkStore.ts";
import type { Finding } from "./finding.ts";

const PACE: Pace = {
  watched: "45 seconds",
  shown: "2 minutes",
  quiet: [
    { after: "30 minutes", every: "5 minutes" },
    { after: "10 minutes", every: "2 minutes" },
  ],
};
const ROUND = Duration.seconds(10);
/** What an agent pushed last may not be known everywhere on its host yet. */
const AFTERWARDS = Duration.seconds(2);
/** How many are asked for at the same time, and in one round. */
const AT_ONCE = 4;
const MOST = 40;

const NOT_KEPT = "Loft could not keep what the host said of it";

const keyOf = (ref: ItemRef) => itemKey(ref.accountId, ref);

interface RoundsOptions {
  readonly watched: (quiet: ReadonlySet<AccountId>) => Effect.Effect<{
    readonly watched: ReadonlyArray<WatchedLink>;
    readonly scripts: ReadonlyArray<LinkId>;
  }>;
  readonly allowedFor: (link: WatchedLink) => Effect.Effect<boolean>;
  readonly finding: Pick<Finding, "find" | "findIssuesOfPulls">;
  /** Looks how something is, by what `marksOf` has for it. */
  readonly look: (ref: ItemRef, mark?: string) => Effect.Effect<void>;
  readonly marksOf: (refs: ReadonlyArray<ItemRef>) => Effect.Effect<ReadonlyMap<ItemRef, string>>;
  /** Takes note that nobody looks at these for a thread. */
  readonly leave: (ids: Iterable<LinkId>) => void;
}

/** What threads wait for besides these, with the same accounts: so all of an account is due again at the same time. */
const waitedForBeside = (due: ReadonlyMap<string, ItemRef>, waited: ReadonlyArray<WatchedLink>) => {
  const asked = new Set([...due.values()].flatMap(({ kind, accountId }) => (kind === "pull" ? [accountId] : [])));
  const beside = waited.flatMap(({ ref }) => {
    const key = keyOf(ref);
    return ref.kind === "pull" && asked.has(ref.accountId) && !due.has(key) ? [[key, ref] as const] : [];
  });
  return [...new Map(beside).values()];
};

/** Looks at links when it is time, and for new ones when an agent has worked. For as long as the scope is there. */
export const makeRounds = Effect.fn("makeRounds")(function* (options: RoundsOptions) {
  const { finding, look, marksOf, leave, allowedFor } = options;
  const accounts = yield* Accounts;
  const store = yield* LinkStore;
  const forges = yield* Forges;
  const threads = yield* Threads;
  /** How many have the app open. */
  let viewers = 0;

  /** One that breaks must not keep the others waiting, nor be the next one again. */
  const lookApart = (ref: ItemRef, mark?: string) =>
    Effect.catchDefect(
      look(ref, mark),
      Effect.fnUntraced(function* (defect) {
        if (isOutage(defect)) {
          return yield* Effect.die(defect);
        }
        yield* Effect.logError("A link was not looked at", { ref, defect });
        yield* ask(store.fail(ref, NOT_KEPT, yield* Clock.currentTimeMillis));
      }),
    );

  /** Looks at `due`, and at `others` only as far as their host tells of them along with those. */
  const lookAtAll = Effect.fnUntraced(function* (due: ReadonlyArray<ItemRef>, others: ReadonlyArray<ItemRef> = []) {
    const marks = yield* marksOf([...due, ...others]);
    const all = [...due, ...others.filter((ref) => marks.has(ref))];
    yield* Effect.forEach(all, (ref) => lookApart(ref, marks.get(ref)), { concurrency: AT_ONCE, discard: true });
  });

  /** Those of threads that were put away at the last look. */
  let resting: ReadonlySet<LinkId> = new Set();

  const returns = yield* Queue.sliding<void>(1);
  const reconsider = Effect.asVoid(Queue.offer(returns, undefined));
  const statusChanged = (yield* Self).tell(STATUSES);
  const listening = yield* FiberMap.make<string>();
  const changed = new Set<string>();

  /** One stream per pull request and account, however many threads wait for it. */
  const listen = Effect.fnUntraced(function* (waited: ReadonlyArray<WatchedLink>, quiet: ReadonlySet<string>) {
    if (waited.length === 0 && (yield* FiberMap.size(listening)) === 0) {
      return [];
    }
    const adapters = yield* forges.adapters;
    const byAccount = new Map(
      (yield* accounts.list).map(({ id, kind, address }) => {
        const adapter = adapters.get(kind);
        return [id, adapter?.forge.address === address ? adapter.code?.listen : undefined];
      }),
    );
    const possible = waited.flatMap((link) => {
      const { ref } = link;
      const hear = byAccount.get(ref.accountId);
      return ref.kind === "pull" && hear !== undefined && !quiet.has(ref.accountId) ? [{ link, hear }] : [];
    });
    const allowed = yield* Effect.filter(possible, ({ link }) => allowedFor(link));
    const wanted = new Map(allowed.map(({ link: { ref }, hear }) => [keyOf(ref), { ref, hear }]));

    const stopped = Array.from(listening, ([key]) => key).filter((key) => !wanted.has(key));
    yield* Effect.forEach(stopped, (key) => FiberMap.remove(listening, key), {
      concurrency: "unbounded",
      discard: true,
    });

    for (const [key, { ref, hear }] of wanted) {
      if (!FiberMap.hasUnsafe(listening, key)) {
        const signal = Effect.sync(() => changed.add(key)).pipe(Effect.andThen(reconsider));
        yield* FiberMap.run(listening, key, hear(ref, accounts.signIn(ref.accountId), signal, statusChanged));
      }
    }

    const keys = [...changed].slice(0, MOST);
    for (const key of keys) {
      changed.delete(key);
    }
    if (changed.size > 0) {
      yield* reconsider;
    }
    return keys.flatMap((key) => wanted.get(key) ?? []);
  });

  const round = Effect.gen(function* () {
    const quiet = yield* accounts.resting;
    yield* Effect.forEach(quiet, ({ id, detail }) => ask(store.rest(id, detail)), { discard: true });
    const putAway = yield* threads.putAway(yield* ask(store.threads));
    const paused = new Set(quiet.map(({ id }) => id));
    const { watched, scripts } = yield* options.watched(paused);
    const waited = watched.filter(({ threadId }) => !putAway.has(threadId));
    const fresh = yield* listen(waited, paused);
    const back = waited.filter(({ id }) => resting.has(id));
    resting = new Set(watched.flatMap(({ id, threadId }) => (putAway.has(threadId) ? [id] : [])));
    leave(resting);
    const due = yield* ask(
      store.due({
        at: yield* Clock.currentTimeMillis,
        isShown: viewers > 0,
        scripts,
        resting: [...paused],
        putAway,
        pace: PACE,
      }),
    );
    // What a thread that is back waits for does not wait for its turn.
    const refs = new Map([...fresh, ...back, ...due].map(({ ref }) => [keyOf(ref), ref]));
    const first = [...refs.values()].slice(0, MOST);
    yield* lookAtAll(first, waitedForBeside(refs, waited).slice(0, MOST - first.length));
  });

  yield* threads.putAways.pipe(
    Stream.runForEach(() => reconsider),
    Effect.forkScoped({ startImmediately: true }),
  );
  yield* forges.changes.pipe(
    Stream.runForEach(() => reconsider),
    Effect.forkScoped,
  );
  yield* keepLooking({
    round: Effect.as(throughOutages(round), ROUND),
    news: Queue.take(returns),
    broken: "Links were not looked at",
    afterBroken: ROUND,
  }).pipe(Effect.forkScoped);

  const afterWork = Effect.fnUntraced(function* (id: ThreadId) {
    const { parent, projectId } = yield* threads.get(id);
    const threadId = parent?.threadId ?? id;
    const known = yield* ask(store.list({ threadId }));
    yield* finding.find(threadId, projectId);
    // What the agent has just done to it should not take a while to be seen, and what comes of a push neither.
    yield* ask(store.stir({ threadId }, yield* Clock.currentTimeMillis));
    // What is merged stays so. Something else that is over may have been opened again.
    const live = known.filter(({ glance }) => glance?.state !== "merged");
    yield* lookAtAll(live.map(({ ref }) => ref));
  });
  yield* threads.settled.pipe(
    Stream.mapEffect(
      (id) =>
        throughOutages(afterWork(id)).pipe(
          Effect.delay(AFTERWARDS),
          Effect.catchTag("NotFound", (error) => Effect.logDebug("Nothing was looked for", { threadId: id, error })),
          Effect.catchDefect((defect) => Effect.logError("Nothing was looked for", { threadId: id, defect })),
        ),
      { concurrency: AT_ONCE },
    ),
    Stream.runDrain,
    Effect.forkScoped({ startImmediately: true }),
  );

  const linkedPulls = yield* PubSub.unbounded<ThreadId>();
  yield* Stream.fromPubSub(linkedPulls).pipe(
    Stream.mapEffect((id) =>
      throughOutages(Effect.flatMap(threads.get(id), ({ projectId }) => finding.findIssuesOfPulls(id, projectId))).pipe(
        Effect.catchTag("NotFound", () => Effect.void),
        Effect.catchDefect((defect) => Effect.logError("No issue was looked for", { threadId: id, defect })),
      ),
    ),
    Stream.runDrain,
    Effect.forkScoped({ startImmediately: true }),
  );

  return {
    reconsider,
    /** Somebody has the app open, for as long as the scope lives. */
    shown: Effect.acquireRelease(
      Effect.sync(() => {
        viewers += 1;
      }),
      () =>
        Effect.sync(() => {
          viewers -= 1;
        }),
    ),
    /** A pull request was linked in a thread, which may speak of issues. */
    pullLinked: (id: ThreadId) => Effect.asVoid(PubSub.publish(linkedPulls, id)),
  };
});
