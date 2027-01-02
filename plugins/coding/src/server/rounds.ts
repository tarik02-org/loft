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
import type { PullRequests } from "../contract/Adapters.ts";
import { Forges } from "./Forges.ts";
import { LinkStore } from "./LinkStore.ts";
import { listeningAt } from "./abilities.ts";
import type { Pace, WatchedLink } from "./LinkStore.ts";
import type { Finding } from "./finding.ts";

const PACE: Pace = {
  watched: "45 seconds",
  heard: "5 minutes",
  confirmed: "10 seconds",
  shown: "2 minutes",
  quiet: [
    { after: "30 minutes", every: "5 minutes" },
    { after: "10 minutes", every: "2 minutes" },
  ],
};
const ROUND = Duration.seconds(10);
/** For how long the other servers may rely on what one hears, if it says no more. */
const HEARD = Duration.toMillis(Duration.minutes(2));
/** How long an account of which little is left is not asked at most, as that may be counted for hours. */
const SPARED = Duration.toMillis(Duration.minutes(5));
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
    const yielding = new Set<AccountId>();
    /** A round over many that have changed could use up what an account may ask in a minute. One more is always read. */
    const lookWhileEnough = Effect.fnUntraced(function* (ref: ItemRef) {
      const isScarce = (yield* accounts.scarce).some(({ id }) => id === ref.accountId);
      if (isScarce && yielding.has(ref.accountId)) {
        changed.add(keyOf(ref));
        return;
      }
      if (isScarce) {
        yielding.add(ref.accountId);
      }
      yield* lookApart(ref, marks.get(ref));
    });
    yield* Effect.forEach(all, lookWhileEnough, { concurrency: AT_ONCE, discard: true });
  });

  /** Those of threads that were put away at the last look. */
  let resting: ReadonlySet<LinkId> = new Set();

  const returns = yield* Queue.sliding<void>(1);
  const reconsider = Effect.asVoid(Queue.offer(returns, undefined));
  const statusChanged = (yield* Self).tell(STATUSES);
  const listening = yield* FiberMap.make<string>();
  const changed = new Set<string>();

  /** What this server has written down of which pull requests it hears, and until when that holds. */
  const heard = new Map<string, { readonly ref: ItemRef; readonly until: number }>();
  const noteHeard = Effect.fnUntraced(function* (
    hearing: ReadonlyMap<string, { readonly ref: ItemRef; readonly hears: PullRequests["hears"] }>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const all = yield* Effect.filter(hearing, ([, { ref, hears }]) => hears?.(ref) ?? Effect.succeed(false));
    const keys = new Set(all.map(([key]) => key));
    const lost = [...heard].filter(([key]) => !keys.has(key));
    const due = all.filter(([key]) => (heard.get(key)?.until ?? 0) < now + HEARD / 2);
    const isOther = lost.length > 0 || due.some(([key]) => !heard.has(key));

    if (lost.length > 0) {
      yield* ask(
        store.hear(
          lost.map(([, { ref }]) => ref),
          null,
        ),
      );
    }
    if (due.length > 0) {
      yield* ask(
        store.hear(
          due.map(([, { ref }]) => ref),
          now + HEARD,
        ),
      );
    }
    for (const [key] of lost) {
      heard.delete(key);
    }
    for (const [key, { ref }] of due) {
      heard.set(key, { ref, until: now + HEARD });
    }
    yield* isOther ? statusChanged : Effect.void;
  });

  /** Until when accounts of which little is left are not asked. */
  const spared = new Map<AccountId, number>();
  /** Those now: each gets a look from time to time, as it may take long until there is more. */
  const sparing = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const scarce = new Map((yield* accounts.scarce).map(({ id, until }) => [id, until]));
    for (const id of [...spared.keys()].filter((one) => !scarce.has(one))) {
      spared.delete(id);
    }
    return new Set(
      [...scarce].flatMap(([id, until]) => {
        const end = spared.get(id);
        const isNow = end === undefined || end > now;
        spared.set(id, end !== undefined && end > now ? end : Math.min(until ?? Infinity, now + SPARED));
        return isNow ? [id] : [];
      }),
    );
  });

  /** One stream per pull request and account, however many threads wait for it. */
  const listen = Effect.fnUntraced(function* (
    waited: ReadonlyArray<WatchedLink>,
    quiet: ReadonlySet<AccountId>,
    scarce: ReadonlySet<AccountId>,
  ) {
    if (waited.length === 0 && heard.size === 0 && (yield* FiberMap.size(listening)) === 0) {
      return [];
    }
    const adapters = yield* forges.adapters;
    const byAccount = new Map(
      (yield* accounts.list).map(({ id, kind, address }) => {
        return [id, listeningAt(adapters.get(kind), address)];
      }),
    );
    const possible = waited.flatMap((link) => {
      const { ref } = link;
      const code = byAccount.get(ref.accountId);
      const hear = code?.listen;
      const hears = code?.hears;
      return ref.kind === "pull" && hear !== undefined && !quiet.has(ref.accountId) ? [{ link, hear, hears }] : [];
    });
    const allowed = yield* Effect.filter(possible, ({ link }) => allowedFor(link));
    const wanted = new Map(allowed.map(({ link: { ref }, ...how }) => [keyOf(ref), { ref, ...how }]));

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

    yield* noteHeard(wanted);

    const ready = [...changed].filter((key) => {
      const account = wanted.get(key)?.ref.accountId;
      return account === undefined || !scarce.has(account);
    });
    const keys = ready.slice(0, MOST);
    for (const key of keys) {
      changed.delete(key);
    }
    if (ready.length > keys.length) {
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
    const scarce = yield* sparing;
    const fresh = yield* listen(waited, paused, scarce);
    const back = waited.filter(({ id }) => resting.has(id));
    resting = new Set(watched.flatMap(({ id, threadId }) => (putAway.has(threadId) ? [id] : [])));
    leave(resting);
    const due = yield* ask(
      store.due({
        at: yield* Clock.currentTimeMillis,
        isShown: viewers > 0,
        scripts,
        resting: [...paused, ...scarce],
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
