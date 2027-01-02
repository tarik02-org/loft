import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isBuiltIn, meantBy } from "./api/discovery.ts";
import { refusal } from "./api/refusal.ts";
import type { Reached } from "./Clusters.ts";
import { healthOf } from "./health.ts";
import { nameOf, refOfObject } from "./object.ts";
import type { KubeObject } from "./object.ts";

const Labels = Schema.Record(Schema.String, Schema.String);
const Expression = Schema.Struct({
  key: Schema.String,
  operator: Schema.Literals(["In", "NotIn", "Exists", "DoesNotExist"]),
  values: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
});
const Selector = Schema.Struct({
  matchLabels: Schema.optionalKey(Schema.NullOr(Labels)),
  matchExpressions: Schema.optionalKey(Schema.NullOr(Schema.Array(Expression))),
});
const selecting = Schema.decodeUnknownOption(Schema.Struct({ spec: Schema.Struct({ selector: Selector }) }));
/** A Service has the labels alone. */
const selectingByLabels = Schema.decodeUnknownOption(Schema.Struct({ spec: Schema.Struct({ selector: Labels }) }));

const expressed = ({ key, operator, values }: typeof Expression.Type): string => {
  switch (operator) {
    case "In":
      return `${key} in (${(values ?? []).join(",")})`;
    case "NotIn":
      return `${key} notin (${(values ?? []).join(",")})`;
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
  if (kind.kind === "Service" && isBuiltIn(kind)) {
    return Option.getOrUndefined(Option.map(selectingByLabels(raw), ({ spec }) => byLabels(spec.selector).join(",")));
  }
  const selector = Option.getOrUndefined(selecting(raw))?.spec.selector;
  const all = [...byLabels(selector?.matchLabels ?? {}), ...(selector?.matchExpressions ?? []).map(expressed)];
  return all.length === 0 ? undefined : all.join(",");
};

const MOST = 200;
const WEIGHT = { Failed: 0, Progressing: 1, Unknown: 2, Ready: 3 } as const;

const begun = ({ head }: KubeObject) => Date.parse(head.creationTimestamp ?? "") || 0;

/** The pods of something, or itself if it is one: those in trouble first, and of these the newest. */
export const podsOf = Effect.fn("podsOf")(function* ({ api, kinds }: Reached, object: KubeObject) {
  const ref = refOfObject(object);
  if (ref.kind.kind === "Pod" && isBuiltIn(ref.kind)) {
    return [object];
  }
  const labels = selectorOf(object);
  const [pods] = meantBy(yield* kinds, "pods");
  if (labels === undefined || labels === "" || pods === undefined) {
    return yield* refusal("Invalid", `${nameOf(ref)} has no pods of its own. Name a pod, or what makes them.`);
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
