import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import { AUTOMATIC } from "@loft/domain/Handover";
import type { Model } from "@loft/domain/Model";
import type { Chosen, ProfileId } from "@loft/domain/Profile";
import { isProviderFailure } from "@loft/domain/ProviderHealth";
import type { Resolved } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { failoverAt, MESSAGE_KINDS } from "@loft/domain/Thread";
import { hindranceOf, namedRoutes } from "@loft/domain/whoRuns";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import { flow } from "effect/Function";

import { Engines } from "../engines/Engines.ts";
import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { KeptInstead, ThreadChoice, ThreadMeta } from "../history/ThreadStore.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";
import { Harnesses } from "../providers/Harnesses.ts";
import { ProviderHealth } from "../providers/ProviderHealth.ts";
import { makeOneThread } from "./oneThread.ts";
import { makePosting } from "./posting.ts";
import type { Threads } from "./Threads.ts";

/** Clocks differ, and a provider that is asked too early says no again. */
const AFTER_RESET = Duration.toMillis("1 minute");
/** Where nobody says for how long it cannot. */
const A_WHILE = Duration.toMillis("15 minutes");
/** What a run may have ended with, or what came after it. All else are notes. */
const TELLING = [...MESSAGE_KINDS, "Assistant", "Failure"] as ReadonlyArray<Thread.ItemContent["_tag"]>;

interface Known {
  /** Of the thread's project. */
  readonly settings: Resolved;
  readonly models: ReadonlyArray<Model>;
}

const withRoute = (choice: ThreadChoice, { id, engine }: Pick<Model, "id" | "engine">): ThreadChoice => ({
  ...choice,
  model: id,
  engine,
});
const isSame = (one: ThreadChoice, other: ThreadChoice) =>
  one.model === other.model && one.engine === other.engine && one.profileId === other.profileId;

/** Another provider, model or profile for a thread while its own cannot: `docs/internals/models.md`. */
export const makeFallingBack = Effect.gen(function* () {
  const store = yield* ThreadStore;
  const inbox = yield* ThreadInbox;
  const engines = yield* Engines;
  const history = yield* History;
  const profiles = yield* Profiles;
  const projects = yield* Projects;
  const health = yield* ProviderHealth;
  const harnesses = yield* Harnesses;
  const transaction = flow(yield* makeAtomically, orDieAway);
  const { meta, turn } = yield* makeOneThread;
  const { post } = yield* makePosting;

  /** What runs one after the other cannot, that first which the thread was given. What is gone is left out. */
  const orderFrom = Effect.fnUntraced(function* (first: ThreadChoice, { settings, models }: Known) {
    const all = yield* profiles.list;
    const through = (choice: ThreadChoice): ReadonlyArray<ThreadChoice> => [
      choice,
      ...namedRoutes(settings, models, choice.model).map((route) => withRoute(choice, route)),
    ];
    if (first.profileId === null) {
      return through(first);
    }
    const order = [first];
    const seen = new Set<ProfileId>([first.profileId]);
    let next: Chosen | undefined = all.find(({ id }) => id === first.profileId)?.next;
    while (next !== undefined) {
      const chosen: Chosen = next;
      next = undefined;
      const choice = yield* profiles
        .choose(chosen, { settings, effort: null })
        .pipe(Effect.catchTag("NotFound", () => Effect.undefined));
      if (choice === undefined) {
        continue;
      }
      const { profileId } = choice;
      if (profileId === null) {
        order.push(...through(choice));
      } else if (!seen.has(profileId)) {
        order.push(choice);
        seen.add(profileId);
        next = all.find(({ id }) => id === profileId)?.next;
      }
    }
    return order;
  });

  /** What goes on where what runs the thread now cannot. */
  const nextFor = Effect.fnUntraced(function* (
    { choice, insteadOf }: { readonly choice: ThreadChoice; readonly insteadOf: KeptInstead | null },
    known: Known,
  ) {
    const { settings, models } = known;
    const { profiles: backups, allowHarnessSwitch } = settings.failover;
    const running = choice.engine ?? (yield* engines.offering(settings, choice.model));
    const order =
      backups.length === 0
        ? yield* orderFrom(insteadOf?.choice ?? choice, known)
        : yield* Effect.forEach(backups, (profile) =>
            profiles
              .choose({ profile }, { settings, effort: null })
              .pipe(Effect.catchTag("NotFound", () => Effect.undefined)),
          );
    const start = backups.length === 0 ? order.findIndex((one) => one !== undefined && isSame(one, choice)) + 1 : 0;
    const harness = yield* harnesses.behind(choice.model);
    for (const one of order.slice(start)) {
      if (
        one !== undefined &&
        !isSame(one, choice) &&
        models.some(({ id, engine }) => id === one.model && engine === one.engine) &&
        hindranceOf(settings, models, one) === undefined &&
        (yield* health.blocked(one.model)) === undefined
      ) {
        const handoff = one.engine !== running || (yield* harnesses.behind(one.model)) !== harness;
        if (allowHarnessSwitch || !handoff) {
          return { next: one, handoff };
        }
      }
    }
    return undefined;
  });

  const lastFailure = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const [last] = yield* history.itemsBefore(id, Number.MAX_SAFE_INTEGER, { kinds: TELLING, most: 1 });
    const failure = last?.content;
    return failure?._tag === "Assistant" || failure?._tag === "Failure" ? failure : undefined;
  });

  const switchTo = Effect.fnUntraced(function* (
    thread: ThreadMeta,
    now: { readonly choice: ThreadChoice; readonly insteadOf: KeptInstead | null },
    { next, handoff }: { readonly next: ThreadChoice; readonly handoff: boolean },
    blocked: boolean,
    trace: ReadonlyArray<string>,
    why: string,
    reset: number | null | undefined,
  ) {
    const { id, model } = thread;
    if (next.profileId !== null) {
      yield* ask(store.choose(id, next));
    } else {
      const until = reset ?? (yield* Clock.currentTimeMillis) + A_WHILE;
      yield* ask(store.standIn(id, next, now.insteadOf ?? { choice: now.choice, why, until }));
    }
    if ((blocked || handoff) && (yield* history.lastTurn(id)) !== undefined) {
      yield* ask(store.setHandover(id, { way: AUTOMATIC }));
    }
    if (!blocked) {
      yield* Effect.orDie(post(thread, { source: "restart", restart: { calls: [], said: [], insteadOf: model } }));
    }
    return { model: next.model, trace };
  });

  const fallBack: Threads["Service"]["fallBack"] = Effect.fn("Threads.fallBack")(function* (
    id,
    status,
    { model, reservation, retried, trace },
  ) {
    yield* turn(id);
    const thread = yield* meta(id);
    const now = yield* ask(store.choiceOf(id));
    if (thread.pendingFailover !== undefined) {
      return "pending" as const;
    }
    const state = status();
    if (state === "working") {
      return "gone" as const;
    }
    if (state === "stopped" || now === undefined || now.choice.model !== model) {
      return "end" as const;
    }

    const blocked = reservation._tag === "Blocked";
    const failure = blocked ? undefined : yield* lastFailure(id);
    const kind = blocked
      ? reservation.issue.reason
      : (failure?.failureKind ?? (failure?.isUnable ? "overloaded" : undefined));
    const label = now.choice.setup?.profile ?? model;
    const reason = `${label}: ${kind?.replaceAll("_", " ") ?? "failed"}${retried ? " (retried)" : ""}`;
    const resetsAt = blocked ? reservation.issue.resetsAt : failure?.limit?.resetsAt;
    const exhausted = history.note(id, {
      isFailover: true,
      _tag: "Failure",
      text: `Couldn't continue. ${[...trace, reason].join(" → ")}. Check Settings → Models.`,
      ...(resetsAt === undefined ? {} : { limit: { resetsAt } }),
    });
    if (!isProviderFailure(kind)) {
      if (trace.length > 0 && kind !== "cancelled") {
        yield* exhausted;
      }
      return "end" as const;
    }

    if (!blocked && kind === "transient" && !retried && (failure?.retryAfter ?? 0) <= Duration.toMillis("1 second")) {
      yield* Effect.orDie(post(thread, { source: "restart", restart: { calls: [], said: [], after: "transient" } }));
      return "retry" as const;
    }
    const issue = blocked
      ? reservation.issue
      : yield* reservation.failed(kind, { retryAfter: failure?.retryAfter, resetsAt: failure?.limit?.resetsAt });
    const { settings } = yield* projects.equipped(thread.projectId);
    const found =
      trace.length >= settings.failover.maxFailoversPerTurn
        ? undefined
        : yield* nextFor(now, { settings, models: yield* engines.models });
    if (found === undefined) {
      if (blocked || retried || trace.length > 0 || settings.failover.profiles.length > 0) {
        yield* exhausted;
      }
      return "end" as const;
    }

    const { delaySeconds } = settings.failover;
    const attempts = [...trace, reason];
    if (delaySeconds > 0) {
      const { next } = found;
      yield* ask(
        store.setPendingFailover(id, {
          id: String(yield* Random.nextInt),
          model,
          target: next.model,
          profileId: next.profileId,
          name: next.setup?.profile ?? next.model,
          reason: kind,
          until: issue?.until ?? null,
          deadline: (yield* Clock.currentTimeMillis) + delaySeconds * 1000,
          phase: "countdown",
          trace: attempts,
          blocked,
        }),
      );
      return "pending" as const;
    }
    const why = failure?._tag === "Failure" ? failure.text : (failure?.error ?? reason);
    const until = failure?.limit === undefined ? issue?.until : failure.limit.resetsAt + AFTER_RESET;
    return yield* switchTo(thread, now, found, blocked, attempts, why, until);
  }, transaction);

  const decideFailover: Threads["Service"]["decideFailover"] = Effect.fn("Threads.decideFailover")(function* (
    id,
    pendingId,
    decision,
  ) {
    yield* turn(id);
    const { pendingFailover: pending } = yield* meta(id);
    const now = yield* Clock.currentTimeMillis;
    if (
      pending?.id !== pendingId ||
      !(
        (pending.phase === "countdown" && now < pending.deadline) ||
        (pending.phase === "waiting" && decision === "stop")
      )
    ) {
      return yield* new Rejected({ reason: "Invalid", detail: "This choice is no longer pending." });
    }
    yield* ask(store.setPendingFailover(id, { ...pending, phase: decision === "wait" ? "waiting" : decision }));
  }, transaction);

  const cancelFailover = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    yield* ask(store.takePositions(id, 0));
    const pending = (yield* ask(store.meta(id)))?.pendingFailover;
    if (pending !== undefined && pending.phase !== "stop") {
      yield* ask(store.setPendingFailover(id, { ...pending, phase: "stop" }));
    }
    return pending !== undefined;
  }, transaction);

  const finishFailover: Threads["Service"]["finishFailover"] = Effect.fn("Threads.finishFailover")(function* (
    id,
    pendingId,
  ) {
    yield* turn(id);
    const thread = yield* meta(id);
    const pending = thread.pendingFailover;
    if (pending?.id !== pendingId) {
      return "gone" as const;
    }

    const at = failoverAt(pending, thread.model);
    if (at === null || at > (yield* Clock.currentTimeMillis)) {
      return "pending" as const;
    }

    const { phase, model, trace, blocked, until } = pending;
    yield* ask(store.setPendingFailover(id, null));
    if (phase === "stop" || thread.model !== model) {
      if (phase === "stop" || blocked) {
        yield* ask(inbox.hold(id));
      }
      return "idle" as const;
    }
    if (phase === "waiting") {
      if (!blocked) {
        yield* Effect.orDie(post(thread, { source: "restart", restart: { calls: [], said: [], after: "failed" } }));
      }
      return { model, trace: trace.slice(0, -1) };
    }

    const now = yield* ask(store.choiceOf(id));
    const { settings } = yield* projects.equipped(thread.projectId);
    const found =
      now === undefined || trace.length > settings.failover.maxFailoversPerTurn
        ? undefined
        : yield* nextFor(now, { settings, models: yield* engines.models });
    if (now === undefined || found?.next.model !== pending.target || found.next.profileId !== pending.profileId) {
      yield* ask(inbox.hold(id));
      yield* history.note(id, {
        _tag: "Failure",
        isFailover: true,
        text: `Couldn't switch to ${pending.name}. Check Settings → Models.`,
      });
      return "failed" as const;
    }
    return yield* switchTo(thread, now, found, blocked, trace, trace.at(-1) ?? pending.reason, until);
  }, transaction);

  const resetHealth: Threads["Service"]["resetHealth"] = Effect.fn("Threads.resetHealth")(function* (key) {
    yield* health.reset(key);
    yield* ask(store.resetFailovers(key, yield* Clock.currentTimeMillis));
  });

  const goBack: Threads["Service"]["goBack"] = Effect.fn("Threads.goBack")(function* (id) {
    yield* turn(id);
    const thread = yield* meta(id);
    const { insteadOf = null } = (yield* ask(store.choiceOf(id))) ?? {};
    const now = yield* Clock.currentTimeMillis;
    if (insteadOf === null || insteadOf.until > now || (yield* history.lastTurn(id)) === "running") {
      return;
    }
    const { choice } = insteadOf;
    const { settings } = yield* projects.equipped(thread.projectId);
    // The profile may say something else by now. One that is deleted leaves what it had.
    const own =
      choice.profileId === null
        ? choice
        : yield* profiles
            .choose({ profile: choice.profileId }, { settings, effort: null })
            .pipe(Effect.catchTag("NotFound", () => Effect.succeed({ ...choice, profileId: null })));
    if (
      (yield* health.blocked(own.model)) === undefined &&
      hindranceOf(settings, yield* engines.models, own) === undefined
    ) {
      yield* ask(store.choose(id, own));
    }
  }, transaction);

  return { fallBack, goBack, decideFailover, finishFailover, cancelFailover, resetHealth };
});
