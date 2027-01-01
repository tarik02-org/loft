import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type * as Thread from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { ThreadStore } from "../history/ThreadStore.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";
import { makeModelChoice } from "./modelChoice.ts";
import { makeOneThread } from "./oneThread.ts";
import type { Threads } from "./Threads.ts";

/** What a person says of a thread: how it works, what it is called, and whether they are done with it. */
export const makeUpdate = Effect.gen(function* () {
  const store = yield* ThreadStore;
  const projects = yield* Projects;
  const profiles = yield* Profiles;
  const transaction = flow(yield* makeAtomically, orDieAway);
  const { get, meta, turn } = yield* makeOneThread;
  const { checkModel } = yield* makeModelChoice;

  const setTitle = Effect.fnUntraced(function* (
    { id, projectId }: Pick<Thread.Thread, "id" | "projectId">,
    title: string,
  ) {
    yield* ask(store.setTitle(id, title));
    yield* projects.followTitle(projectId);
  });

  const retitle: Threads["Service"]["retitle"] = Effect.fn("Threads.retitle")(function* (id, { was, is }) {
    yield* turn(id);
    const thread = yield* meta(id);
    if (thread.title === was) {
      yield* setTitle(thread, is);
    }
  }, transaction);

  const update = Effect.fn("Threads.update")(function* (
    id: Thread.ThreadId,
    change: Thread.UpdateThread,
    by?: "person",
  ) {
    // A run may end meanwhile, or somebody else change it: what is read here is still so when it is written.
    yield* turn(id);
    const before = yield* meta(id);
    const { title, unread } = change;
    if (
      [change.model, change.engine, change.effort, change.speed, change.context, change.cache].some(
        (said) => said !== undefined,
      )
    ) {
      const { settings } = yield* projects.equipped(before.projectId);
      // Whoever says any of these by hand leaves the profile.
      const effort = change.effort === undefined ? before.effort : change.effort;
      // What settings name counts once a model is chosen, and not for one that the thread has.
      const engine = change.engine ?? (change.model === undefined ? (before.engine ?? undefined) : undefined);
      const context = change.context === undefined ? before.context : change.context;
      const cache = change.cache === undefined ? before.cache : change.cache;
      const sameRoute =
        (change.model ?? before.model) === before.model && (change.engine ?? before.engine) === before.engine;
      const speed =
        change.speed ??
        (sameRoute && (before.profile === undefined || change.model === undefined) ? before.speed : undefined);
      const plain = { settings, engine, preferred: before.engine, effort, speed, context, cache };
      const choice = yield* profiles.choose(change.model ?? before.model, plain);
      if (change.model !== undefined || change.engine !== undefined) {
        yield* checkModel(settings, choice, choice.setup?.profile);
      }
      yield* ask(store.choose(id, choice));
    }
    if (change.handover !== undefined) {
      yield* ask(store.setHandover(id, change.handover));
    }
    if (unread !== undefined) {
      yield* ask(store.setUnread(id, unread));
    }
    if (change.isQuiet !== undefined) {
      yield* ask(store.setQuiet(id, change.isQuiet));
    }
    if (change.settled !== undefined) {
      yield* ask(store.settle(id, change.settled));
      // It would rest on in a project that is settled.
      yield* change.settled ? projects.settledThread(before) : projects.comeBack(id);
    }
    if (change.level !== undefined) {
      yield* ask(store.setLevel(id, change.level, by === "person"));
    }
    if (change.settings !== undefined) {
      const { settings, lasts = 0 } = change.settings ?? {};
      const now = yield* Clock.currentTimeMillis;
      yield* ask(store.setSettings(id, settings === undefined ? null : { settings, until: now + lasts }));
    }
    if (title !== undefined && title !== before.title) {
      yield* setTitle(before, title);
    }
    return yield* get(id);
  }, transaction);

  return { retitle, update };
});
