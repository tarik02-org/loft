import * as Iso from "@loft/utils/Iso";
import * as Plural from "@loft/utils/Plural";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isBuiltIn, meantBy } from "./api/discovery.ts";
import type { KindOf } from "./api/discovery.ts";
import { chainOf, Link, makeReading, Said, saidOf } from "./chain.ts";
import type { Reading } from "./chain.ts";
import type { Reached } from "./Clusters.ts";
import { eventsOf, Happening } from "./events.ts";
import { healthOf, isLeftover, isSuspended, troublesIn } from "./health.ts";
import type { Health } from "./health.ts";
import { nameOf, refOfObject } from "./object.ts";
import type { KubeObject, Ref } from "./object.ts";
import { podsOf } from "./pods.ts";

/** Of one kind, in one look. */
const PAGE = 500;
const MOST_PAGES = 4;
const AT_ONCE = 8;
/** Problems that one answer tells, and what it tells of each. */
const MOST = 40;
const MOST_PODS = 5;
const MOST_EVENTS = 8;
/** What is still coming after this is a problem too, in milliseconds. */
const PATIENCE = 5 * 60_000;

/**
 * Of the built-in kinds, those that do something. All others only hold settings, or are made by these. Definitions of
 * custom ones are left out: a cluster with many has megabytes of them, and they hardly ever fail.
 */
const BUILT_IN: ReadonlySet<string> = new Set([
  "APIService",
  "DaemonSet",
  "Deployment",
  "HorizontalPodAutoscaler",
  "Job",
  "Namespace",
  "Node",
  "PersistentVolume",
  "PersistentVolumeClaim",
  "Pod",
  "StatefulSet",
]);

const Container = Schema.Struct({
  container: Schema.String,
  reason: Schema.String,
  message: Schema.String,
  restarts: Schema.Finite,
});
const Problem = Schema.Struct({
  resource: Schema.String,
  ...Said,
  since: Schema.optionalKey(Schema.String),
  containers: Schema.optionalKey(Schema.Array(Container)),
  /** Others with the same trouble and the same owner. */
  alike: Schema.optionalKey(Schema.Array(Schema.String)),
  events: Schema.optionalKey(Schema.Array(Happening)),
  chain: Schema.Array(Link),
});
type Problem = typeof Problem.Type;
export const Diagnosis = Schema.Struct({
  /** Of one resource alone: how it is, also where that is well. */
  resource: Schema.optionalKey(
    Schema.Struct({
      resource: Schema.String,
      ...Said,
      suspended: Schema.optionalKey(Schema.Literal(true)),
      events: Schema.Array(Happening),
      chain: Schema.Array(Link),
    }),
  ),
  problems: Schema.Array(Problem),
  /** Of Flux, what somebody has suspended. */
  suspended: Schema.optionalKey(Schema.Array(Schema.String)),
  /** What is missing here, such as kinds that the token may not read. */
  leftOut: Schema.optionalKey(Schema.Array(Schema.String)),
  looked: Schema.Struct({ kinds: Schema.Finite, resources: Schema.Finite }),
});
export type Diagnosis = typeof Diagnosis.Type;

interface Troubled {
  readonly object: KubeObject;
  readonly ref: Ref;
  readonly health: Extract<Health, { readonly _tag: "Failed" | "Progressing" }>;
}

/** What fails, and what should have come by now. */
const isProblem = (object: KubeObject, health: Health, now: number): health is Troubled["health"] => {
  if (health._tag === "Failed") {
    return true;
  }
  if (health._tag !== "Progressing") {
    return false;
  }
  const since = health.since ?? Date.parse(object.head.creationTimestamp ?? "");
  // One that waits for its first consumer does so for as long as nobody wants it.
  return now - since > PATIENCE && health.reason !== "WaitForFirstConsumer";
};

const troubledAmong = (objects: ReadonlyArray<KubeObject>, now: number): ReadonlyArray<Troubled> =>
  objects.flatMap((object) => {
    const health = healthOf(object, now);
    return isProblem(object, health, now) ? [{ object, ref: refOfObject(object), health }] : [];
  });

/** Those that a look goes through: built-in ones that do something, and custom ones that say how they do. */
const lookedAt = (kinds: ReadonlyArray<KindOf>, isOneNamespace: boolean): ReadonlyArray<KindOf> => {
  const first = new Map<string, KindOf>();
  for (const one of kinds) {
    const key = `${one.group}/${one.kind}`;
    const isWanted = isBuiltIn(one) ? BUILT_IN.has(one.kind) : one.subresources.has("status");
    if (!first.has(key) && isWanted && one.verbs.has("list") && (one.isNamespaced || !isOneNamespace)) {
      first.set(key, one);
    }
  }
  return [...first.values()];
};

const allOf = Effect.fnUntraced(function* (
  { api }: Reached,
  kind: KindOf,
  { namespace, labels }: { readonly namespace: string | undefined; readonly labels?: string },
) {
  const objects: Array<KubeObject> = [];
  let page: string | undefined;
  for (let looked = 0; looked < MOST_PAGES; looked += 1) {
    const found = yield* api.list({ kind, namespace, labels, limit: PAGE, page });
    objects.push(...found.objects);
    page = found.page;
    if (page === undefined) {
      break;
    }
  }
  return { objects, isCut: page !== undefined };
});

const containersOf = (object: KubeObject, now: number) =>
  object.kind.kind === "Pod" && isBuiltIn(object.kind)
    ? troublesIn(object, now).map(({ container, reason, message, restarts }) => ({
        container,
        reason,
        message,
        restarts,
      }))
    : [];

/** Of its pods, or of what else has the same owner and the same trouble, one tells of all. */
const together = (all: ReadonlyArray<Troubled>): ReadonlyArray<readonly [Troubled, ...ReadonlyArray<Troubled>]> => {
  const groups = Map.groupBy(all, ({ object, ref, health }) => {
    const owner = object.head.ownerReferences?.find(({ controller }) => controller === true);
    return owner === undefined
      ? nameOf(ref)
      : [ref.namespace, ref.kind.kind, owner.kind, owner.name, health.reason].join(" ");
  });
  return [...groups.values()].flatMap(([first, ...others]) => (first === undefined ? [] : [[first, ...others]]));
};

/** What failed comes before what is late, and pods before what only waits for them. */
const byWeight = ({ health, ref }: Troubled): number =>
  (health._tag === "Failed" ? 0 : 2) + (ref.kind.kind === "Pod" ? 0 : 1);

const describing = Effect.fnUntraced(function* (
  reached: Reached,
  reading: Reading,
  [first, ...others]: readonly [Troubled, ...ReadonlyArray<Troubled>],
  now: number,
) {
  const { object, ref, health } = first;
  const containers = containersOf(object, now);
  // What holds up a pod that has not begun, only its events say.
  const isSilent = ref.kind.kind === "Pod" && containers.length === 0 && health.message === "";
  const events = isSilent ? yield* happenedTo(reached, ref, true) : [];
  return {
    resource: nameOf(ref),
    ...saidOf(health),
    ...(health.since === undefined ? {} : { since: Iso.of(health.since) }),
    // Of a single one, the message says it all.
    ...(containers.length < 2 ? {} : { containers }),
    ...(others.length === 0 ? {} : { alike: others.map((one) => nameOf(one.ref)) }),
    ...(events.length === 0 ? {} : { events }),
    chain: yield* chainOf(reading, object, now),
  } satisfies Problem;
});

/** Nothing where the token may not read them: they only add to what is known. */
const happenedTo = Effect.fnUntraced(
  function* ({ api, kinds }: Reached, { kind, name, namespace }: Ref, isTrouble: boolean) {
    const [events] = meantBy(yield* kinds, "events");
    if (events === undefined) {
      return [];
    }
    const found = yield* eventsOf(api, { kind: events, namespace, about: { kind: kind.kind, name }, isTrouble });
    return found.events.slice(0, MOST_EVENTS);
  },
  Effect.catchReason("ClusterRefusal", "Forbidden", () => Effect.succeed([])),
);

const describeAll = Effect.fnUntraced(function* (
  reached: Reached,
  reading: Reading,
  found: ReadonlyArray<Troubled>,
  now: number,
) {
  const groups = together(found).toSorted(([one], [other]) => byWeight(one) - byWeight(other));
  const described = yield* Effect.forEach(
    groups.slice(0, MOST),
    (group) => Effect.map(describing(reached, reading, group, now), (problem) => ({ problem, first: group[0] })),
    { concurrency: AT_ONCE },
  );
  // What made them is well again, or has done what it was for.
  const isOver = ({ problem, first }: (typeof described)[number]) =>
    isLeftover(first.object) && problem.chain[0]?.state === "ready";
  const left = described.filter((one) => !isOver(one));
  const above = new Set(left.flatMap(({ problem }) => problem.chain.map(({ resource }) => resource)));
  const leftovers = described.length - left.length;
  return {
    // One that is above another problem is told of there.
    problems: left.flatMap(({ problem }) => (above.has(problem.resource) ? [] : [problem])),
    leftOut: [
      ...(leftovers === 0
        ? []
        : [`${Plural.count(leftovers, "kind")} of pods that failed before, whose owner is well now`]),
      ...(groups.length > MOST
        ? [`${groups.length - MOST} more problems. Name a \`namespace\` to see less at once.`]
        : []),
    ],
  };
});

/** In one line: a token that reads only some groups may miss dozens of kinds. */
const notAllowed = (kinds: ReadonlyArray<KindOf>): ReadonlyArray<string> => {
  const builtIn = kinds.filter(isBuiltIn).map(({ plural }) => plural);
  const custom = [
    ...Map.groupBy(
      kinds.filter((kind) => !isBuiltIn(kind)),
      ({ group }) => group,
    ),
  ].map(([group, [first, ...others]]) =>
    others.length === 0 ? `${first?.plural}.${group}` : `${others.length + 1} kinds of ${group}`,
  );
  return kinds.length === 0 ? [] : [`The token may not list ${[...builtIn, ...custom].join(", ")}`];
};

/** What is wrong in a cluster, or in one namespace of it. */
export const diagnose = Effect.fn("diagnose")(function* (reached: Reached, namespace: string | undefined) {
  const now = yield* Clock.currentTimeMillis;
  const kinds = lookedAt(yield* reached.freshKinds, namespace !== undefined);
  const looks = yield* Effect.forEach(
    kinds,
    (kind) =>
      allOf(reached, kind, { namespace }).pipe(
        Effect.map(({ objects, isCut }) => ({
          objects,
          isForbidden: false,
          leftOut: isCut ? `Of ${kind.plural} only the first ${objects.length} were looked at` : undefined,
        })),
        Effect.catchReasons("ClusterRefusal", {
          Forbidden: () => Effect.succeed({ objects: [], isForbidden: true, leftOut: undefined }),
          // Its server is away, or its definition has just gone.
          Missing: () => Effect.succeed({ objects: [], isForbidden: false, leftOut: undefined }),
          Other: (_, { detail }) =>
            Effect.succeed({ objects: [], isForbidden: false, leftOut: `${kind.plural}: ${detail}` }),
        }),
      ),
    { concurrency: AT_ONCE },
  );
  const objects = looks.flatMap((look) => look.objects);

  const reading = makeReading(reached);
  for (const object of objects) {
    reading.put(refOfObject(object), object);
  }
  const { problems, leftOut } = yield* describeAll(reached, reading, troubledAmong(objects, now), now);
  const suspended = objects.filter(isSuspended).map((object) => nameOf(refOfObject(object)));
  const missing = [
    ...notAllowed(kinds.filter((_, at) => looks[at]?.isForbidden === true)),
    ...looks.flatMap((look) => look.leftOut ?? []),
    ...leftOut,
  ];
  return {
    problems,
    ...(suspended.length === 0 ? {} : { suspended }),
    ...(missing.length === 0 ? {} : { leftOut: missing }),
    looked: { kinds: kinds.length, resources: objects.length },
  } satisfies Diagnosis;
});

/** How one resource is, with its pods and all above it. */
export const diagnoseOne = Effect.fn("diagnoseOne")(function* (reached: Reached, ref: Ref) {
  const now = yield* Clock.currentTimeMillis;
  const reading = makeReading(reached);
  const object = yield* reading.get(ref);
  const pods = ref.kind.kind === "Pod" ? [] : Option.getOrElse(yield* Effect.option(podsOf(reached, object)), () => []);
  const troubled = troubledAmong([...pods, ...(ref.kind.kind === "Pod" ? [object] : [])], now);
  const { problems, leftOut } = yield* describeAll(reached, reading, troubled, now);
  return {
    resource: {
      resource: nameOf(ref),
      ...saidOf(healthOf(object, now)),
      ...(isSuspended(object) ? { suspended: true as const } : {}),
      events: yield* happenedTo(reached, ref, false),
      chain: yield* chainOf(reading, object, now),
    },
    problems: problems.slice(0, MOST_PODS),
    ...(leftOut.length === 0 ? {} : { leftOut }),
    looked: { kinds: 1, resources: 1 + pods.length },
  } satisfies Diagnosis;
});
