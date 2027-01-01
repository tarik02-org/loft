import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { Model } from "@loft/domain/Model";
import type { Chosen, ProfileId } from "@loft/domain/Profile";
import type { Resolved } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { MESSAGE_KINDS } from "@loft/domain/Thread";
import { hindranceOf, namedRoutes } from "@loft/domain/whoRuns";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { Engines } from "../engines/Engines.ts";
import { History } from "../history/History.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { KeptInstead, ThreadChoice } from "../history/ThreadStore.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";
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
  const engines = yield* Engines;
  const history = yield* History;
  const profiles = yield* Profiles;
  const projects = yield* Projects;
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
    const order = yield* orderFrom(insteadOf?.choice ?? choice, known);
    const unique = order.filter((one, at) => order.findIndex((other) => isSame(one, other)) === at);
    return unique
      .slice(unique.findIndex((one) => isSame(one, choice)) + 1)
      .find(
        (one) =>
          !isSame(one, choice) &&
          models.some(({ id, engine }) => id === one.model && engine === one.engine) &&
          hindranceOf(settings, models, one) === undefined,
      );
  });

  const hasNext: Threads["Service"]["hasNext"] = Effect.fn("Threads.hasNext")(function* (thread, known) {
    const { model, engine, insteadOf, profile } = thread;
    // Each message asks this, and mostly it is known without a trip to the database.
    if (insteadOf === undefined && (profile === undefined || profile.id === null)) {
      return namedRoutes(known.settings, known.models, model).some((one) => one.id !== model || one.engine !== engine);
    }
    if (insteadOf === undefined && (yield* profiles.list).find(({ id }) => id === profile?.id)?.next === undefined) {
      return false;
    }
    const now = yield* ask(store.choiceOf(thread.id));
    return now !== undefined && (yield* nextFor(now, known)) !== undefined;
  });

  const fallBack: Threads["Service"]["fallBack"] = Effect.fn("Threads.fallBack")(function* (id, isAtWork) {
    yield* turn(id);
    const thread = yield* meta(id);
    const [last] = yield* history.itemsBefore(id, Number.MAX_SAFE_INTEGER, { kinds: TELLING, most: 1 });
    const failure = last?.content;
    const now = yield* ask(store.choiceOf(id));
    const hasFailed = failure?._tag === "Assistant" || failure?._tag === "Failure";
    if (isAtWork() || now === undefined || !hasFailed || failure.isUnable !== true) {
      return false;
    }
    const { settings } = yield* projects.equipped(thread.projectId);
    const next = yield* nextFor(now, { settings, models: yield* engines.models });
    if (next === undefined) {
      return false;
    }
    const why = failure._tag === "Failure" ? failure.text : (failure.error ?? "");
    const until =
      failure.limit === undefined ? (yield* Clock.currentTimeMillis) + A_WHILE : failure.limit.resetsAt + AFTER_RESET;
    yield* ask(store.standIn(id, next, now.insteadOf ?? { choice: now.choice, why, until }));
    // The agent keeps all that it has done, and hears that it was cut off.
    yield* Effect.orDie(
      post(thread, { source: "restart", restart: { calls: [], said: [], insteadOf: now.choice.model } }),
    );
    return true;
  }, transaction);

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
    if (hindranceOf(settings, yield* engines.models, own) === undefined) {
      yield* ask(store.choose(id, own));
    }
  }, transaction);

  return { hasNext, fallBack, goBack };
});
