import type { PluginAction } from "@loft/domain/Access";
import * as Tool from "@loft/engine/Tool";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { Asking, Intent, PluginTool as AnyTool } from "@loft/plugin/server/PluginTool";
import * as Iso from "@loft/utils/Iso";
import * as Plural from "@loft/utils/Plural";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { isBuiltIn } from "../api/discovery.ts";
import { refusal } from "../api/refusal.ts";
import type { ClusterRefusal } from "../api/refusal.ts";
import { applyOne, managerOf, planApply } from "../applying.ts";
import type { Planned } from "../applying.ts";
import { makeReading } from "../chain.ts";
import type { Reached } from "../Clusters.ts";
import type { Differences } from "../difference.ts";
import { meant } from "../finding.ts";
import type { Meant } from "../finding.ts";
import { askedNow, isFlux, sourceOf } from "../flux.ts";
import { isSuspended } from "../health.ts";
import { nameOf, refOfObject } from "../object.ts";
import type { KubeObject, Ref } from "../object.ts";
import { makePlans } from "../plans.ts";
import { action, CLUSTER, One, targetOf } from "./kit.ts";
import type { Kit } from "./kit.ts";

/** What few threads need, so no request has the schemas: agents look them up. */
export const RARE = "changing a Kubernetes cluster";
/** A person has to see all of what they allow, and Loft shows no more than this on one card. */
const MOST_SHOWN = 20_000;
const MOST_REPLICAS = 1000;

const DESPITE = Schema.optionalKey(
  Schema.Boolean.annotate({
    description: "Only if the person wants it although Flux will undo it. They are always asked.",
  }),
);

const RESTART = action("restart", "restart *");
const SCALE = action("scale", "scale *");
const RECONCILE = action("reconcile", "have Flux look at * now");
const SUSPEND = action("suspend", "have Flux leave * alone");
const RESUME = action("resume", "have Flux go on with *");
const APPLY = action("apply", "change *", "diff");
const DELETE = action("delete", "delete *");

const namesOf = (some: ReadonlyArray<Planned>) => some.map(({ ref }) => nameOf(ref));
const doubtIn = (doubts: ReadonlyArray<string>) => (doubts.length === 0 ? {} : { doubt: doubts.join("\n") });
const forPerson = (isManaged: boolean) => (isManaged ? ({ isForPerson: true } as const) : {});

/** What is done to one that is there. */
interface Change<Input> {
  readonly name: string;
  readonly description: string;
  readonly action: PluginAction;
  readonly input: Schema.Codec<Input & Meant & { readonly cluster: string }, unknown>;
  /** Left out where something is lost by it. */
  readonly mayBeUsual?: true;
  readonly plan: (
    reached: Reached,
    object: KubeObject,
    input: Input,
  ) => Effect.Effect<Omit<Intent, "target" | "group"> & { readonly also?: Ref | undefined }, ClusterRefusal>;
  /** Does it to the very one that was looked at, and says what is done. */
  readonly run: (reached: Reached, object: KubeObject, input: Input) => Effect.Effect<string, ClusterRefusal>;
}

const makeChange = <Input>({ on }: Kit, change: Change<Input>): AnyTool => {
  const plans = makePlans<KubeObject>();
  return PluginTool.make({
    name: change.name,
    category: "dangerous",
    description: change.description,
    rareFor: RARE,
    input: change.input,
    ...(change.mayBeUsual === undefined ? {} : { mayBeUsual: true }),
    asks: {
      action: change.action,
      ...(change.mayBeUsual === undefined ? {} : { mayBeForOthers: true }),
      of: (input, asking: Asking) =>
        on(
          input.cluster,
          Effect.fnUntraced(function* (reached) {
            const ref = yield* meant(reached, input);
            const object = yield* reached.api.get(ref);
            const { also, ...said } = yield* change.plan(reached, object, input);
            yield* plans.keep(asking, object);
            return [
              { ...targetOf(reached, ref), ...said },
              ...(also === undefined ? [] : [{ ...targetOf(reached, also), ...said }]),
            ];
          }),
        ),
    },
    run: (input, call) =>
      Effect.flatMap(plans.take(call), (object) => on(input.cluster, (reached) => change.run(reached, object, input))),
  });
};

/** With it, a cluster refuses what is meant for another one of the same name. */
const only = ({ head: { uid } }: KubeObject) => (uid === undefined ? {} : { uid });

const mustBe = (isIt: boolean, detail: string) => (isIt ? Effect.void : Effect.fail(refusal("Invalid", detail)));
const mustBeFlux = (ref: Ref, what: string) =>
  mustBe(isFlux(ref.kind), `${nameOf(ref)} is nothing of Flux, which alone can be ${what}`);

const PAUSED = { suspend: "suspended", resume: "resumed" } as const;

/** Where Flux has from what it applies there. */
const sourceRefOf = Effect.fnUntraced(function* (reached: Reached, object: KubeObject) {
  const source = sourceOf(object)?.source;
  return (
    (source && (yield* makeReading(reached).refOf(source))) ??
    (yield* refusal(
      "Invalid",
      `${nameOf(refOfObject(object))} has no source of its own. Call it without \`withSource\`.`,
    ))
  );
});

const ROLLED: ReadonlySet<string> = new Set(["DaemonSet", "Deployment", "StatefulSet"]);

const readScale = Schema.decodeUnknownEffect(
  Schema.Struct({ spec: Schema.Struct({ replicas: Schema.optionalKey(Schema.Finite) }) }),
);
const replicasOf = ({ api }: Reached, ref: Ref) =>
  Effect.map(api.part(ref, "scale", readScale), ({ spec }) => spec.replicas ?? 0);

/** Nothing where nobody undoes it, and a refusal that leads to where one changes it instead. */
const doubtOfFlux = Effect.fnUntraced(function* (reached: Reached, object: KubeObject, isMeant = false) {
  const managed = yield* managerOf(reached, object);
  return managed === undefined ? undefined : isMeant ? managed.doubt : yield* refusal("Invalid", managed.instead);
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

const Despite = Schema.Struct({ ...One, despiteFlux: DESPITE });

const Applied = Schema.Struct({ applied: Schema.Array(Schema.String), unchanged: Schema.Array(Schema.String) });

/** What agents do that changes something. */
export const makeChangingTools = (kit: Kit, differences: Differences): ReadonlyArray<AnyTool> => {
  const applies = makePlans<ReadonlyArray<Planned>>();

  const apply = PluginTool.make({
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
            const all = yield* planApply(reached, differences, manifests, { force, despiteFlux });
            yield* applies.keep(asking, all);
            const changing = all.filter(({ patch }) => patch !== "");
            const room = Math.floor(MOST_SHOWN / Math.max(1, changing.length));
            const long = changing.find(({ patch }) => patch.length > room);
            if (long !== undefined) {
              return yield* Tool.failed(
                `The diff is too long for the person to look at, most of all that of ${nameOf(long.ref)}. Apply fewer at once, or only the fields that change.`,
              );
            }
            const told = new Set<string>();
            return changing.map(({ ref, patch, doubts, isManaged }): Intent => {
              const fresh = doubts.filter((doubt) => !told.has(doubt));
              for (const doubt of fresh) {
                told.add(doubt);
              }
              return Object.assign(targetOf(reached, ref), { detail: patch }, doubtIn(fresh), forPerson(isManaged));
            });
          }),
        ),
    },
    run: ({ cluster }, call) =>
      Effect.flatMap(applies.take(call), (all) =>
        kit.on(
          cluster,
          Effect.fnUntraced(function* (reached) {
            const changing = all.filter(({ patch }) => patch !== "");
            for (const [at, one] of changing.entries()) {
              yield* applyOne(reached, differences, one).pipe(
                Effect.catchTag("ClusterRefusal", ({ reason, detail }) => {
                  const [done, left] = [namesOf(changing.slice(0, at)), namesOf(changing.slice(at + 1))];
                  return Effect.fail(
                    refusal(
                      reason._tag,
                      [
                        `${nameOf(one.ref)}: ${detail}`,
                        ...(done.length === 0 ? [] : [`Applied before that: ${done.join(", ")}.`]),
                        ...(left.length === 0 ? [] : [`Not tried any more: ${left.join(", ")}.`]),
                      ].join("\n"),
                    ),
                  );
                }),
              );
            }
            const value = {
              applied: namesOf(changing),
              unchanged: namesOf(all.filter(({ patch }) => patch === "")),
            };
            const text = [
              ...(value.applied.length === 0 ? [] : [`Applied ${value.applied.join(", ")} in ${cluster}.`]),
              ...(value.unchanged.length === 0 ? [] : [`Already so: ${value.unchanged.join(", ")}.`]),
            ];
            return { value, text: text.join(" ") };
          }),
        ),
      ),
  });

  return [
    apply,
    makeChange(kit, {
      name: "restart",
      description: "Restarts a Deployment, StatefulSet or DaemonSet: its pods are replaced one after another.",
      action: RESTART,
      input: Schema.Struct(One),
      mayBeUsual: true,
      plan: (_, object) => {
        const ref = refOfObject(object);
        return Effect.as(
          mustBe(
            isBuiltIn(ref.kind) && ROLLED.has(ref.kind.kind),
            `${nameOf(ref)} can't be restarted: only a Deployment, StatefulSet or DaemonSet can. A pod is made anew once it is deleted.`,
          ),
          { detail: "" },
        );
      },
      run: Effect.fnUntraced(function* ({ api, cluster }, object) {
        const annotations = { "kubectl.kubernetes.io/restartedAt": Iso.of(yield* Clock.currentTimeMillis) };
        const ref = refOfObject(object);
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
      plan: Effect.fnUntraced(function* (reached, object, { replicas, despiteFlux }) {
        const ref = refOfObject(object);
        yield* mustBe(ref.kind.subresources.has("scale"), `${nameOf(ref)} can't be scaled`);
        const doubt = yield* doubtOfFlux(reached, object, despiteFlux);
        const before = yield* replicasOf(reached, ref);
        return {
          does: `scale ${reached.cluster.name}/${nameOf(ref)} from ${before} to ${replicas}`,
          detail: "",
          ...(doubt === undefined ? {} : { doubt, isForPerson: true }),
        };
      }),
      run: Effect.fnUntraced(function* ({ api, cluster }, object, { replicas }) {
        const ref = refOfObject(object);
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
      plan: Effect.fnUntraced(function* (reached, object, { withSource = false }) {
        const ref = refOfObject(object);
        yield* mustBeFlux(ref, "reconciled");
        yield* mustBe(
          !isSuspended(object),
          `${nameOf(ref)} is suspended. Flux does nothing with it until it is resumed.`,
        );
        return { detail: "", also: withSource ? yield* sourceRefOf(reached, object) : undefined };
      }),
      run: Effect.fnUntraced(function* (reached, object, { withSource = false }) {
        const { api, cluster } = reached;
        const at = Iso.of(yield* Clock.currentTimeMillis);
        const ref = refOfObject(object);
        const source = withSource ? yield* sourceRefOf(reached, object) : undefined;
        yield* source === undefined ? Effect.void : api.patch(source, { body: askedNow(at) });
        yield* api.patch(ref, { body: { metadata: { ...only(object), ...askedNow(at).metadata } } });
        return `Flux looks at ${nameOf(ref)} in ${cluster.name} now. \`kubernetes__watch\` wakes you once it is done.`;
      }),
    }),
    ...(["suspend", "resume"] as const).map((name) =>
      makeChange(kit, {
        name,
        description:
          name === "suspend"
            ? "Has Flux leave a HelmRelease, Kustomization or source alone, until it is resumed."
            : "Has Flux go on with one that was suspended.",
        action: name === "suspend" ? SUSPEND : RESUME,
        input: Schema.Struct(One),
        mayBeUsual: true,
        plan: (_, object) => {
          const ref = refOfObject(object);
          return Effect.as(mustBeFlux(ref, PAUSED[name]), { detail: "" });
        },
        run: Effect.fnUntraced(function* ({ api, cluster }, object) {
          const ref = refOfObject(object);
          yield* api.patch(ref, { body: { metadata: only(object), spec: { suspend: name === "suspend" } } });
          return `${nameOf(ref)} in ${cluster.name} is ${PAUSED[name]}.`;
        }),
      }),
    ),
    makeChange(kit, {
      name: "delete",
      description: "Deletes a resource, with all that it owns.",
      action: DELETE,
      input: Despite,
      plan: Effect.fnUntraced(function* (reached, object, { despiteFlux }) {
        const doubt = yield* doubtOfFlux(reached, object, despiteFlux);
        const { uid, creationTimestamp } = object.head;
        return {
          // By the ID, the person's yes is for this one, and not for another that has its name by then.
          detail: [`Created ${creationTimestamp ?? "at an unknown time"}`, `UID ${uid ?? "unknown"}`].join("\n"),
          doubt: [...(doubt === undefined ? [] : [doubt]), lostWith(object)].join("\n"),
          ...(doubt === undefined ? {} : { isForPerson: true }),
        };
      }),
      run: Effect.fnUntraced(function* ({ api, cluster }, object) {
        const ref = refOfObject(object);
        const { uid } = object.head;
        yield* uid === undefined
          ? Effect.fail(refusal("Invalid", `${nameOf(ref)} has no UID, so it can't be deleted`))
          : api.remove(ref, uid);
        return `Deleted ${nameOf(ref)} in ${cluster.name}.`;
      }),
    }),
  ];
};
