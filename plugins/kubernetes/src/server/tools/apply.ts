import * as Tool from "@loft/engine/Tool";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { Intent } from "@loft/plugin/server/PluginTool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { refusal } from "../api/refusal.ts";
import { applyOne, planApply } from "../applying.ts";
import type { Plan } from "../applying.ts";
import type { Reached } from "../Clusters.ts";
import type { Differences } from "../difference.ts";
import { nameOf } from "../object.ts";
import type { Named } from "../object.ts";
import { makePlans } from "../plans.ts";
import { action, CLUSTER, DESPITE, forPerson, MOST_SHOWN, RARE, targetOf } from "./kit.ts";
import type { Kit } from "./kit.ts";

const APPLY = action("apply", "change *", "diff");

const Applied = Schema.Struct({ applied: Schema.Array(Schema.String), unchanged: Schema.Array(Schema.String) });

const named = (some: ReadonlyArray<{ readonly ref: Named }>) => some.map(({ ref }) => nameOf(ref));

/** What the person reads of each. What is the same for several, such as that Flux undoes it, is said with the first. */
const intentsOf = (reached: Reached, { changing }: Plan): ReadonlyArray<Intent> =>
  changing.map(({ ref, patch, doubts, isManaged }, at) => {
    const told = new Set(changing.slice(0, at).flatMap((one) => one.doubts));
    const fresh = doubts.filter((doubt) => !told.has(doubt));
    return {
      ...targetOf(reached, ref),
      detail: patch,
      ...(fresh.length === 0 ? {} : { doubt: fresh.join("\n") }),
      ...forPerson(isManaged),
    };
  });

/** A person has to see all of what they allow. */
const mustFit = ({ changing }: Plan) => {
  const room = Math.floor(MOST_SHOWN / Math.max(1, changing.length));
  const long = changing.find(({ patch }) => patch.length > room);
  return long === undefined
    ? Effect.void
    : Effect.fail(
        Tool.failed(
          `The diff is too long for the person to look at, most of all that of ${nameOf(long.ref)}. Apply fewer at once, or only the fields that change.`,
        ),
      );
};

/** One after another. Where one fails, the agent hears what was done before it, and what was not tried. */
const applyAll = Effect.fnUntraced(function* (reached: Reached, differences: Differences, { changing }: Plan) {
  for (const [at, one] of changing.entries()) {
    yield* applyOne(reached, differences, one).pipe(
      Effect.catchTag("ClusterRefusal", ({ reason, detail }) => {
        const [done, left] = [named(changing.slice(0, at)), named(changing.slice(at + 1))];
        const said = [
          `${nameOf(one.ref)}: ${detail}`,
          ...(done.length === 0 ? [] : [`Applied before that: ${done.join(", ")}.`]),
          ...(left.length === 0 ? [] : [`Not tried any more: ${left.join(", ")}.`]),
        ];
        return Effect.fail(refusal(reason._tag, said.join("\n")));
      }),
    );
  }
});

export const makeApply = (kit: Kit, differences: Differences) => {
  const plans = makePlans<Plan>();
  return PluginTool.make({
    name: "apply",
    category: "dangerous",
    mayBeUsual: true,
    description:
      "Applies manifests, as `kubectl apply --server-side` does. The cluster tries them first, and the person sees the diff of all at once. If something changed meanwhile, it isn't applied.",
    rareFor: RARE,
    input: Schema.Struct({
      cluster: CLUSTER,
      manifests: Schema.NonEmptyString.annotate({
        description: "YAML, several with `---` between. Only the fields that you want to set.",
      }),
      force: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "Takes over fields that others set. The person is shown which." }),
      ),
      despiteFlux: DESPITE,
    }),
    output: Applied,
    asks: {
      action: APPLY,
      of: ({ cluster, manifests, force = false, despiteFlux = false }, asking) =>
        kit.on(
          cluster,
          Effect.fnUntraced(function* (reached) {
            const plan = yield* planApply(reached, differences, manifests, { force, despiteFlux });
            yield* mustFit(plan);
            yield* plans.keep(asking, plan);
            return intentsOf(reached, plan);
          }),
        ),
    },
    run: Effect.fnUntraced(function* ({ cluster }, call) {
      const plan = yield* plans.take(call);
      yield* kit.on(cluster, (reached) => applyAll(reached, differences, plan));
      const value = { applied: named(plan.changing), unchanged: plan.unchanged.map(nameOf) };
      const text = [
        ...(value.applied.length === 0 ? [] : [`Applied ${value.applied.join(", ")} in ${cluster}.`]),
        ...(value.unchanged.length === 0 ? [] : [`Already so: ${value.unchanged.join(", ")}.`]),
      ];
      return { value, text: text.join(" ") };
    }),
  });
};
