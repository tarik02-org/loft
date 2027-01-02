import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { refusal } from "./api/refusal.ts";
import type { ClusterRefusal } from "./api/refusal.ts";
import { chainOf, makeReading } from "./chain.ts";
import type { Reached } from "./Clusters.ts";
import type { Differences } from "./difference.ts";
import { managedBy } from "./managed.ts";
import { wantedIn } from "./manifests.ts";
import type { Wanted } from "./manifests.ts";
import { nameOf, objectIn } from "./object.ts";
import type { JsonObject, KubeObject, Ref } from "./object.ts";

/** Its controllers write into it all the time, and each time it has another version. */
const TRIES = 5;

/** One that is there; nothing where it is not. */
export const there = ({ api }: Reached, ref: Ref) =>
  Effect.catchReason(api.get(ref), "ClusterRefusal", "Missing", () => Effect.undefined);

export const managerOf = Effect.fnUntraced(function* (reached: Reached, object: KubeObject) {
  const { kind, head } = object;
  const links = yield* chainOf(makeReading(reached), object, yield* Clock.currentTimeMillis);
  return managedBy(nameOf({ kind, name: head.name, namespace: head.namespace }), links);
});

/** What would be done to one, as the person is shown it. */
export interface Planned extends Wanted {
  readonly before: KubeObject | undefined;
  readonly patch: string;
  readonly force: boolean;
  /** What the person should know of it. */
  readonly doubts: ReadonlyArray<string>;
  readonly isManaged: boolean;
}

interface How {
  readonly force: boolean;
  readonly despiteFlux: boolean;
}

/** A cluster says it as a failure: `Apply failed with 1 conflict: conflict with "flux": .spec.replicas`. */
const takenOver = (name: string, conflict: string): string => {
  const said = /^Apply failed with \d+ conflicts?: ([\s\S]*)$/.exec(conflict)?.[1];
  return said === undefined
    ? `It takes over fields of ${name} that others set. ${conflict}`
    : `It takes over fields of ${name} that are ${said
        .replaceAll(/conflicts? with /g, "set by ")
        .replaceAll(":\n- ", ": ")
        .replaceAll("\n- ", ", ")
        .replaceAll("\n", "; ")}`;
};

const planOne = Effect.fnUntraced(function* (
  reached: Reached,
  differences: Differences,
  { ref, body }: Wanted,
  { force, despiteFlux }: How,
) {
  const { api } = reached;
  const before = yield* there(reached, ref);
  const name = nameOf(ref);

  const managed = before === undefined ? undefined : yield* managerOf(reached, before);
  const leadsElsewhere = managed === undefined || despiteFlux ? undefined : refusal("Invalid", managed.instead);

  const dryRun = (isForced: boolean) => api.apply(ref, { body, force: isForced, isDryRun: true });
  const { after, taken } = yield* dryRun(false).pipe(
    Effect.map((answer) => ({ after: answer, taken: undefined })),
    Effect.catchReason("ClusterRefusal", "Conflict", (_, { detail }) =>
      leadsElsewhere !== undefined
        ? Effect.fail(leadsElsewhere)
        : force
          ? Effect.map(dryRun(true), (answer) => ({ after: answer, taken: detail }))
          : Effect.fail(
              refusal(
                "Conflict",
                `${name}: ${detail} Nothing was done. Leave these fields out, or take them over with \`force\`, which the person is shown.`,
              ),
            ),
    ),
  );
  const patch = yield* differences.between(`${reached.cluster.name}/${name}`, before, after);
  if (patch !== "" && leadsElsewhere !== undefined) {
    return yield* leadsElsewhere;
  }
  return {
    ref,
    body,
    before,
    patch,
    force: taken !== undefined,
    isManaged: managed !== undefined,
    doubts: [
      ...(managed === undefined ? [] : [managed.doubt]),
      ...(taken === undefined ? [] : [takenOver(name, taken)]),
    ],
  } satisfies Planned;
});

/** Has the cluster say what an apply would come to. Nothing is changed by that. */
export const planApply = Effect.fn("planApply")(function* (
  reached: Reached,
  differences: Differences,
  manifests: string,
  how: How,
) {
  const all = yield* wantedIn(reached, manifests);
  return yield* Effect.forEach(all, (one) => planOne(reached, differences, one, how), { concurrency: 4 });
});

/** No object has it, so it fits only where there is none yet. */
const NO_VERSION = "1";
/**
 * With these, the cluster refuses what is meant for another version than this. Without the UID it would make one anew that
 * is gone by now.
 */
const expected = (before: KubeObject | undefined): JsonObject =>
  before === undefined
    ? { resourceVersion: NO_VERSION }
    : { resourceVersion: before.head.resourceVersion ?? NO_VERSION, uid: before.head.uid ?? "unknown" };

/** Does what was planned to one, and only if it is still as it was then. */
export const applyOne = Effect.fn("applyOne")(function* (
  reached: Reached,
  differences: Differences,
  { ref, body, before: planned, patch, force }: Planned,
): Effect.fn.Return<void, ClusterRefusal> {
  const { api } = reached;
  const changed = refusal(
    "Conflict",
    `${nameOf(ref)} was changed by somebody else meanwhile, so it was not applied. Look at it, and apply it again.`,
  );
  let before = planned;
  for (let tries = 1; ; tries += 1) {
    const metadata = {
      ...objectIn(body, "metadata"),
      ...expected(before),
    };
    const isLast = tries === TRIES;
    const isDone = yield* api.apply(ref, { body: { ...body, metadata }, force, isDryRun: false }).pipe(
      Effect.as(true),
      Effect.catchReason("ClusterRefusal", "Conflict", (_, error) =>
        isLast ? Effect.fail(error) : Effect.succeed(false),
      ),
    );
    if (isDone) {
      return;
    }
    // A conflict says that nothing was done. It is tried again where the same one would still change in the same way.
    before = yield* there(reached, ref);
    if (before?.head.uid !== planned?.head.uid) {
      return yield* changed;
    }
    const after = yield* Effect.catchReason(
      api.apply(ref, { body, force, isDryRun: true }),
      "ClusterRefusal",
      "Conflict",
      () => Effect.fail(changed),
    );
    const name = `${reached.cluster.name}/${nameOf(ref)}`;
    if ((yield* differences.between(name, before, after)) !== patch) {
      return yield* changed;
    }
  }
});
