import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { meantBy } from "./api/discovery.ts";
import { maybe } from "./api/maybe.ts";
import { refusal } from "./api/refusal.ts";
import type { Reached } from "./Clusters.ts";
import { healthOf } from "./health.ts";
import { isPod, nameOf, refOfObject } from "./object.ts";
import type { KubeObject } from "./object.ts";

const Labels = Schema.Record(Schema.String, Schema.String);
const Expression = Schema.Struct({
  key: Schema.String,
  operator: Schema.Literals(["In", "NotIn", "Exists", "DoesNotExist"]),
  values: maybe(Schema.Array(Schema.String)),
});
const Selector = Schema.Struct({ matchLabels: maybe(Labels), matchExpressions: maybe(Schema.Array(Expression)) });
const selecting = Schema.decodeUnknownOption(Schema.Struct({ spec: Schema.Struct({ selector: Selector }) }));
/** A Service has the labels alone. */
const selectingByLabels = Schema.decodeUnknownOption(Schema.Struct({ spec: Schema.Struct({ selector: Labels }) }));

const expressed = ({ key, operator, values = [] }: typeof Expression.Type): string => {
  switch (operator) {
    case "In":
      return `${key} in (${values.join(",")})`;
    case "NotIn":
      return `${key} notin (${values.join(",")})`;
    case "Exists":
      return key;
    case "DoesNotExist":
      return `!${key}`;
  }
};
const byLabels = (labels: Readonly<Record<string, string>>): ReadonlyArray<string> =>
  Object.entries(labels).map(([key, value]) => `${key}=${value}`);

/** By which labels it knows its pods, as one asks for them; nothing where it has none. */
const selectorOf = ({ kind, raw }: KubeObject): string | undefined => {
  const isService = kind.group === "" && kind.kind === "Service";
  const all = isService
    ? Option.map(selectingByLabels(raw), ({ spec }) => byLabels(spec.selector))
    : Option.map(selecting(raw), ({ spec: { selector } }) => [
        ...byLabels(selector.matchLabels ?? {}),
        ...(selector.matchExpressions ?? []).map(expressed),
      ]);
  return Option.getOrElse(all, () => []).join(",") || undefined;
};

const MOST = 200;
const WEIGHT = { Failed: 0, Progressing: 1, Unknown: 2, Ready: 3 } as const;

const begun = ({ head }: KubeObject) => Date.parse(head.creationTimestamp ?? "") || 0;

/** The pods of something, or itself if it is one: those in trouble first, and of these the newest. Nothing for a kind that has none. */
export const podsIn = Effect.fn("podsIn")(function* ({ api, kinds }: Reached, object: KubeObject) {
  const ref = refOfObject(object);
  if (isPod(ref.kind)) {
    return [object];
  }
  const labels = selectorOf(object);
  const [pods] = meantBy(yield* kinds, "pods");
  if (labels === undefined || pods === undefined) {
    return undefined;
  }
  const found = yield* api.list({ kind: pods, namespace: ref.namespace, labels, limit: MOST });
  const now = yield* Clock.currentTimeMillis;
  return found.objects.toSorted(
    (one, other) =>
      WEIGHT[healthOf(one, now)._tag] - WEIGHT[healthOf(other, now)._tag] ||
      begun(other) - begun(one) ||
      one.head.name.localeCompare(other.head.name),
  );
});

/** The same for what an agent wants of them. */
export const podsOf = Effect.fnUntraced(function* (reached: Reached, object: KubeObject) {
  const pods = yield* podsIn(reached, object);
  return (
    pods ??
    (yield* refusal(
      "Invalid",
      `${nameOf(refOfObject(object))} has no pods of its own. Name a pod, or what makes them.`,
    ))
  );
});
