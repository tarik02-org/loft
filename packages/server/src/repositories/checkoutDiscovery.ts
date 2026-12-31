import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { ask } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import { environmentMeant } from "../projects/environmentMeant.ts";
import { Projects } from "../projects/Projects.ts";
import { CheckoutStore } from "./CheckoutStore.ts";
import type { Repositories, Trace } from "./Repositories.ts";

/** Follows, one after another, where agents have worked, to know in which checkouts that was. */
export const makeCheckoutDiscovery = Effect.fn("makeCheckoutDiscovery")(function* (
  around: Repositories["Service"]["around"],
) {
  const checkouts = yield* CheckoutStore;
  const projects = yield* Projects;

  const traces = yield* Queue.sliding<{
    readonly projectId: ProjectId;
    readonly trace: Trace;
    readonly number: number;
  }>(200);
  let count = 0;
  /** The number of the last trace of each project that has some to follow. */
  const last = new Map<ProjectId, number>();
  // Of all projects together: when there are too many, the oldest are never followed, and a later one ends the wait.
  const followed = yield* SubscriptionRef.make(0);
  const follow = Effect.fnUntraced(function* (projectId: ProjectId, { at, paths }: Trace) {
    const environment = environmentMeant(yield* projects.equipped(projectId, "any"), at);
    if (environment === undefined) {
      return;
    }
    for (const path of paths) {
      const found = yield* around(environment, path);
      if (found !== undefined) {
        yield* ask(checkouts.see(projectId, { environmentId: environment.id, path: found.path, remote: found.remote }));
      }
    }
  });
  yield* Queue.take(traces).pipe(
    Effect.flatMap(({ projectId, trace, number }) =>
      throughOutages(follow(projectId, trace)).pipe(
        // The project may be gone by now.
        Effect.ignore,
        Effect.catchDefect((defect) => Effect.logError("A checkout was not looked for", { projectId, defect })),
        Effect.andThen(
          Effect.suspend(() => {
            if (last.get(projectId) === number) {
              last.delete(projectId);
            }
            return SubscriptionRef.set(followed, number);
          }),
        ),
      ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  return {
    /** Has it followed, after all that wait. */
    notice: (projectId: ProjectId, trace: Trace) =>
      Effect.sync(() => {
        count += 1;
        last.set(projectId, count);
        Queue.offerUnsafe(traces, { projectId, trace, number: count });
      }),
    /** Waits until the last one of a project was, or was dropped. */
    noticed: Effect.fn("Repositories.noticed")(function* (projectId: ProjectId) {
      const number = last.get(projectId);
      if (number !== undefined) {
        yield* SubscriptionRef.changes(followed).pipe(
          Stream.takeUntil((done) => done >= number),
          Stream.runDrain,
        );
      }
    }),
  };
});
