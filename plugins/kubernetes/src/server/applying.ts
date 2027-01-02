import * as Effect from "effect/Effect";

import type { ClusterApi } from "./api/ClusterApi.ts";
import { refusal } from "./api/refusal.ts";
import type { ClusterRefusal } from "./api/refusal.ts";
import type { Reached } from "./Clusters.ts";
import type { Differences } from "./difference.ts";
import { managerOf } from "./managed.ts";
import { wantedIn } from "./manifests.ts";
import type { Wanted } from "./manifests.ts";
import { nameOf, objectIn } from "./object.ts";
import type { JsonObject, Ref } from "./object.ts";

/** Its controllers write into it all the time, and each time it has another version. */
const RETRIES = 4;

/**
 * What an apply says of how one was, so that the cluster refuses it for any other. Without the UID, a version alone would
 * make one anew that is gone by now.
 */
type Before =
  | { readonly _tag: "New" }
  | { readonly _tag: "Was"; readonly uid: string; readonly resourceVersion: string };
const NEW: Before = { _tag: "New" };
/** No object has it, so it fits only where there is none yet. */
const NO_VERSION = "1";
const expected = (before: Before): JsonObject =>
  before._tag === "New"
    ? { resourceVersion: NO_VERSION }
    : { resourceVersion: before.resourceVersion, uid: before.uid };

/** How one is that somebody wants to apply to. */
const lookAt = Effect.fnUntraced(function* (api: ClusterApi, ref: Ref) {
  const object = yield* Effect.catchReason(api.get(ref), "ClusterRefusal", "Missing", () => Effect.undefined);
  if (object === undefined) {
    return { object, before: NEW };
  }
  const { uid, resourceVersion } = object.head;
  return uid === undefined || resourceVersion === undefined
    ? yield* refusal("Invalid", `${nameOf(ref)} is only computed by the cluster, and nobody can set it`)
    : { object, before: { _tag: "Was", uid, resourceVersion } satisfies Before };
});

/** What would be done to one, as the person is shown it. */
export interface Planned extends Wanted {
  readonly before: Before;
  readonly patch: string;
  readonly force: boolean;
  /** What the person should know of it. */
  readonly doubts: ReadonlyArray<string>;
  readonly isManaged: boolean;
}
export interface Plan {
  readonly changing: ReadonlyArray<Planned>;
  /** Those that are so already. */
  readonly unchanged: ReadonlyArray<Ref>;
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

/** Nothing where it is so already. */
const planOne = Effect.fnUntraced(function* (
  reached: Reached,
  differences: Differences,
  { ref, body }: Wanted,
  { force, despiteFlux }: How,
): Effect.fn.Return<Planned | undefined, ClusterRefusal> {
  const name = nameOf(ref);
  const { object, before } = yield* lookAt(reached.api, ref);
  const managed = object && (yield* managerOf(reached, object));
  const leadsElsewhere = managed === undefined || despiteFlux ? undefined : refusal("Invalid", managed.instead);

  const dryRun = (isForced: boolean) => reached.api.apply(ref, { body, force: isForced, isDryRun: true });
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

  const patch = yield* differences.between(`${reached.cluster.name}/${name}`, object, after);
  if (patch === undefined) {
    return undefined;
  }
  if (leadsElsewhere !== undefined) {
    return yield* leadsElsewhere;
  }
  return {
    ref,
    body,
    before,
    patch,
    force: taken !== undefined,
    isManaged: managed !== undefined,
    doubts: [managed?.doubt ?? [], taken === undefined ? [] : takenOver(name, taken)].flat(),
  };
});

/** Has the cluster say what an apply would come to. Nothing is changed by that. */
export const planApply = Effect.fn("planApply")(function* (
  reached: Reached,
  differences: Differences,
  manifests: string,
  how: How,
) {
  const all = yield* Effect.forEach(
    yield* wantedIn(reached, manifests),
    (one) => Effect.map(planOne(reached, differences, one, how), (planned) => ({ ref: one.ref, planned })),
    { concurrency: 4 },
  );
  return {
    changing: all.flatMap(({ planned }) => planned ?? []),
    unchanged: all.flatMap(({ ref, planned }) => (planned === undefined ? [ref] : [])),
  } satisfies Plan;
});

/** Does what was planned to one, and only if it is still as it was then. */
export const applyOne = Effect.fn("applyOne")(function* (
  { api, cluster }: Reached,
  differences: Differences,
  { ref, body, before: planned, patch, force }: Planned,
) {
  const name = nameOf(ref);
  const changed = refusal(
    "Conflict",
    `${name} was changed by somebody else meanwhile, so it was not applied. Look at it, and apply it again.`,
  );

  const isSame = (before: Before) =>
    before._tag === "New" || planned._tag === "New" ? before._tag === planned._tag : before.uid === planned.uid;
  /** How it is now, if it is the same one still, and the apply would still change it in the same way. */
  const stillSame = Effect.gen(function* () {
    const { object, before } = yield* lookAt(api, ref);
    if (!isSame(before)) {
      return yield* changed;
    }
    const after = yield* Effect.catchReason(
      api.apply(ref, { body, force, isDryRun: true }),
      "ClusterRefusal",
      "Conflict",
      () => Effect.fail(changed),
    );
    const now = yield* differences.between(`${cluster.name}/${name}`, object, after);
    return now === patch ? before : yield* changed;
  });

  const applyTo = (before: Before, retries: number): Effect.Effect<void, ClusterRefusal> => {
    const metadata = { ...objectIn(body, "metadata"), ...expected(before) };
    return api.apply(ref, { body: { ...body, metadata }, force, isDryRun: false }).pipe(
      Effect.asVoid,
      // A conflict says that nothing was done.
      Effect.catchReason("ClusterRefusal", "Conflict", (_, error) =>
        retries === 0 ? Effect.fail(error) : Effect.flatMap(stillSame, (now) => applyTo(now, retries - 1)),
      ),
    );
  };
  yield* applyTo(planned, RETRIES);
});
