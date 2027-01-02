import type { PluginAction } from "@loft/domain/Access";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { Intent, PluginTool as AnyTool } from "@loft/plugin/server/PluginTool";
import * as Iso from "@loft/utils/Iso";
import * as Plural from "@loft/utils/Plural";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { isBuiltIn } from "../api/discovery.ts";
import { maybe } from "../api/maybe.ts";
import { refusal } from "../api/refusal.ts";
import type { ClusterRefusal } from "../api/refusal.ts";
import { makeReading } from "../chain.ts";
import type { Reached } from "../Clusters.ts";
import { meant } from "../finding.ts";
import type { Meant } from "../finding.ts";
import { askedAt, isFlux, sourceOf } from "../flux.ts";
import { isSuspended } from "../health.ts";
import { managerOf } from "../managed.ts";
import { nameOf } from "../object.ts";
import type { KubeObject, Ref } from "../object.ts";
import { makePlans } from "../plans.ts";
import { action, DESPITE, forPerson, One, RARE, targetOf } from "./kit.ts";
import type { Kit } from "./kit.ts";

const MOST_REPLICAS = 1000;

const RESTART = action("restart", "restart *");
const SCALE = action("scale", "scale *");
const RECONCILE = action("reconcile", "have Flux look at * now");
const SUSPEND = action("suspend", "have Flux leave * alone");
const RESUME = action("resume", "have Flux go on with *");
const DELETE = action("delete", "delete *");

/** One that is there, as it was looked at. */
interface Looked {
  readonly ref: Ref;
  readonly object: KubeObject;
}
/** What the person reads of it, where there is more than its name. */
interface Said extends Partial<Pick<Intent, "detail" | "does" | "doubt" | "isForPerson">> {
  /** Something else that it is done to. */
  readonly also?: Ref | undefined;
}
/** What is done to one that is there. */
interface Change<Input> {
  readonly name: string;
  readonly description: string;
  readonly action: PluginAction;
  readonly input: Schema.Codec<Input & Meant & { readonly cluster: string }, unknown>;
  /** Left out where something is lost by it. */
  readonly mayBeUsual?: true;
  readonly plan: (reached: Reached, looked: Looked, input: Input) => Effect.Effect<Said, ClusterRefusal>;
  /** Does it to the very one that was looked at, and says what is done. */
  readonly run: (
    reached: Reached,
    looked: Looked & Pick<Said, "also">,
    input: Input,
  ) => Effect.Effect<string, ClusterRefusal>;
}

const makeChange = <Input>({ on }: Kit, change: Change<Input>): AnyTool => {
  const plans = makePlans<Looked & Pick<Said, "also">>();
  return PluginTool.make({
    name: change.name,
    category: "dangerous",
    description: change.description,
    rareFor: RARE,
    input: change.input,
    ...(change.mayBeUsual && { mayBeUsual: true }),
    asks: {
      action: change.action,
      ...(change.mayBeUsual && { mayBeForOthers: true }),
      of: (input, asking) =>
        on(
          input.cluster,
          Effect.fnUntraced(function* (reached) {
            const ref = yield* meant(reached, input);
            const looked = { ref, object: yield* reached.api.get(ref) };
            const { also, ...said } = yield* change.plan(reached, looked, input);
            yield* plans.keep(asking, { ...looked, also });
            const intentFor = (one: Ref): Intent => ({ ...targetOf(reached, one), detail: "", ...said });
            return [ref, also ?? []].flat().map(intentFor);
          }),
        ),
    },
    run: (input, call) =>
      Effect.flatMap(plans.take(call), (looked) => on(input.cluster, (reached) => change.run(reached, looked, input))),
  });
};

/** With it, a cluster refuses what is meant for another one of the same name. */
const only = ({ head: { uid } }: KubeObject) => (uid === undefined ? {} : { uid });

const mustBe = (isIt: boolean, detail: string) => (isIt ? Effect.void : Effect.fail(refusal("Invalid", detail)));
const mustBeFlux = (ref: Ref, what: string) =>
  mustBe(isFlux(ref.kind), `${nameOf(ref)} is nothing of Flux, which alone can be ${what}`);

/** Where Flux has from what it applies there. */
const sourceRefOf = Effect.fnUntraced(function* (reached: Reached, { ref, object }: Looked) {
  const from = sourceOf(object);
  const source = from && (yield* makeReading(reached).refOf(from.source));
  return (
    source ?? (yield* refusal("Invalid", `${nameOf(ref)} has no source of its own. Call it without \`withSource\`.`))
  );
});

const ROLLED: ReadonlySet<string> = new Set(["DaemonSet", "Deployment", "StatefulSet"]);

const readScale = Schema.decodeUnknownEffect(
  Schema.Struct({ spec: Schema.Struct({ replicas: maybe(Schema.Finite) }) }),
);

/** What the person is warned of where Flux undoes it. Unless they want it all the same, the agent is led to Git. */
const despite = Effect.fnUntraced(function* (reached: Reached, object: KubeObject, isMeant = false) {
  const managed = yield* managerOf(reached, object);
  return managed === undefined || isMeant ? managed?.doubt : yield* refusal("Invalid", managed.instead);
});

/** What goes along, or is lost for good. */
const lostWith = ({ kind, head: { name } }: KubeObject): string => {
  const own = isBuiltIn(kind) ? kind.kind : "";
  switch (own) {
    case "Namespace":
      return `All that is in the namespace ${name} goes with it. It can't be brought back.`;
    case "CustomResourceDefinition":
      return "All resources of this kind go with it, in all namespaces. They can't be brought back.";
    case "PersistentVolumeClaim":
    case "PersistentVolume":
      return "Its data may go with it, and can't be brought back then.";
    case "Pod":
      return "What made it makes a new one. One that nothing made is gone.";
    default:
      return "All that it owns goes with it. It can't be brought back.";
  }
};

/** What agents do that changes something which is there. */
export const makeChangingTools = (kit: Kit): ReadonlyArray<AnyTool> => [
  makeChange(kit, {
    name: "restart",
    description: "Restarts a Deployment, StatefulSet or DaemonSet: its pods are replaced one after another.",
    action: RESTART,
    input: Schema.Struct(One),
    mayBeUsual: true,
    plan: (_, { ref }) =>
      Effect.as(
        mustBe(
          isBuiltIn(ref.kind) && ROLLED.has(ref.kind.kind),
          `${nameOf(ref)} can't be restarted: only a Deployment, StatefulSet or DaemonSet can. A pod is made anew once it is deleted.`,
        ),
        {},
      ),
    run: Effect.fnUntraced(function* ({ api, cluster }, { ref, object }) {
      const annotations = { "kubectl.kubernetes.io/restartedAt": Iso.of(yield* Clock.currentTimeMillis) };
      yield* api.patch(ref, {
        body: { metadata: only(object), spec: { template: { metadata: { annotations } } } },
      });
      return `${nameOf(ref)} in ${cluster.name} restarts. \`kubernetes__watch\` wakes you once that is over.`;
    }),
  }),

  makeChange(kit, {
    name: "scale",
    description: "Sets how many pods a workload has.",
    action: SCALE,
    input: Schema.Struct({
      ...One,
      replicas: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MOST_REPLICAS })),
      despiteFlux: DESPITE,
    }),
    mayBeUsual: true,
    plan: Effect.fnUntraced(function* (reached, { ref, object }, { replicas, despiteFlux }) {
      yield* mustBe(ref.kind.subresources.has("scale"), `${nameOf(ref)} can't be scaled`);
      const doubt = yield* despite(reached, object, despiteFlux);
      const { spec } = yield* reached.api.part(ref, "scale", readScale);
      return {
        does: `scale ${reached.cluster.name}/${nameOf(ref)} from ${spec.replicas ?? 0} to ${replicas}`,
        ...(doubt === undefined ? {} : { doubt }),
        ...forPerson(doubt !== undefined),
      };
    }),
    run: Effect.fnUntraced(function* ({ api, cluster }, { ref, object }, { replicas }) {
      yield* api.patch(ref, { subresource: "scale", body: { metadata: only(object), spec: { replicas } } });
      return `${nameOf(ref)} in ${cluster.name} is to have ${Plural.count(replicas, "pod")} now.`;
    }),
  }),

  makeChange(kit, {
    name: "reconcile",
    description: "Has Flux look at a HelmRelease, Kustomization or source now, and apply what is new.",
    action: RECONCILE,
    input: Schema.Struct({
      ...One,
      withSource: Schema.optionalKey(Schema.Boolean.annotate({ description: "Fetches its source first." })),
    }),
    mayBeUsual: true,
    plan: Effect.fnUntraced(function* (reached, looked, { withSource = false }) {
      const { ref, object } = looked;
      yield* mustBeFlux(ref, "reconciled");
      yield* mustBe(
        !isSuspended(object),
        `${nameOf(ref)} is suspended. Flux does nothing with it until it is resumed.`,
      );
      return { also: withSource ? yield* sourceRefOf(reached, looked) : undefined };
    }),
    run: Effect.fnUntraced(function* ({ api, cluster }, { ref, object, also: source }) {
      const annotations = askedAt(Iso.of(yield* Clock.currentTimeMillis));
      yield* source === undefined ? Effect.void : api.patch(source, { body: { metadata: { annotations } } });
      yield* api.patch(ref, { body: { metadata: { ...only(object), annotations } } });
      return `Flux looks at ${nameOf(ref)} in ${cluster.name} now. \`kubernetes__watch\` wakes you once it is done.`;
    }),
  }),

  ...[
    {
      name: "suspend",
      description: "Has Flux leave a HelmRelease, Kustomization or source alone, until it is resumed.",
      action: SUSPEND,
      is: "suspended",
    },
    { name: "resume", description: "Has Flux go on with one that was suspended.", action: RESUME, is: "resumed" },
  ].map(({ is, ...said }) =>
    makeChange(kit, {
      ...said,
      input: Schema.Struct(One),
      mayBeUsual: true,
      plan: (_, { ref }) => Effect.as(mustBeFlux(ref, is), {}),
      run: Effect.fnUntraced(function* ({ api, cluster }, { ref, object }) {
        yield* api.patch(ref, { body: { metadata: only(object), spec: { suspend: said.name === "suspend" } } });
        return `${nameOf(ref)} in ${cluster.name} is ${is}.`;
      }),
    }),
  ),

  makeChange(kit, {
    name: "delete",
    description: "Deletes a resource, with all that it owns.",
    action: DELETE,
    input: Schema.Struct({ ...One, despiteFlux: DESPITE }),
    plan: Effect.fnUntraced(function* (reached, { object }, { despiteFlux }) {
      const doubt = yield* despite(reached, object, despiteFlux);
      const { uid, creationTimestamp } = object.head;
      return {
        // By the ID, the person's yes is for this one, and not for another that has its name by then.
        detail: [`Created ${creationTimestamp ?? "at an unknown time"}`, `UID ${uid ?? "unknown"}`].join("\n"),
        doubt: [doubt ?? [], lostWith(object)].flat().join("\n"),
        ...forPerson(doubt !== undefined),
      };
    }),
    run: Effect.fnUntraced(function* ({ api, cluster }, { ref, object }) {
      const { uid } = object.head;
      yield* uid === undefined
        ? Effect.fail(refusal("Invalid", `${nameOf(ref)} has no UID, so it can't be deleted`))
        : api.remove(ref, uid);
      return `Deleted ${nameOf(ref)} in ${cluster.name}.`;
    }),
  }),
];
