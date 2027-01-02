import type { PluginAction } from "@loft/domain/Access";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Equipment } from "@loft/plugin/server/Equipment";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { Intent } from "@loft/plugin/server/PluginTool";
import { outside } from "@loft/plugin/server/outside";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { PLUGIN } from "../../topics.ts";
import type { ClusterRefusal } from "../api/refusal.ts";
import { Clusters } from "../Clusters.ts";
import type { Reached } from "../Clusters.ts";
import { asYaml, nameOf } from "../object.ts";
import type { Ref } from "../object.ts";

export const CLUSTER = Schema.String.annotate({ description: "By its name, as `kubernetes__clusters` has it." });
export const KIND = Schema.NonEmptyString.annotate({
  description: "`Deployment`, `pods`, or with its group where several are called so: `cluster.postgresql.cnpg.io`.",
});
export const One = {
  cluster: CLUSTER,
  kind: KIND,
  name: Schema.NonEmptyString,
  namespace: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "For kinds that are in one." })),
};

/** A person has to see all of what they allow, and Loft shows no more than this on one card. */
export const MOST_SHOWN = 20_000;
/** Of one answer. A script gets all of it. */
const LONGEST = 48_000;

const SELF: ReadonlySet<string> = new Set(["Unreachable", "Certificate", "SignIn"]);
/** Words for the agent, which say of which cluster they are where that itself is the trouble. */
export const told = <A, R>(
  { cluster }: Pick<Reached, "cluster">,
  effect: Effect.Effect<A, ClusterRefusal | Tool.ToolFailure, R>,
) =>
  Effect.catchTag(effect, "ClusterRefusal", ({ reason, detail }) =>
    Effect.fail(Tool.failed(SELF.has(reason._tag) ? `${cluster.name} can't be used now: ${detail}` : detail)),
  );

/** An answer with what a cluster says: as it is for a script, and marked as words from outside for the agent. */
export const fromCluster = <A extends Schema.Json>(what: string, value: A, text = asYaml(value)) => ({
  value,
  text: outside({
    what,
    text: Excerpt.counted(text, LONGEST, "call it in a script, and return only what you need"),
  }),
});

export const makeKit = Effect.gen(function* () {
  const clusters = yield* Clusters;
  const equipment = yield* Equipment;

  /** Those that the agent has. */
  const here = Effect.gen(function* () {
    const { projectId, threadId } = yield* Caller;
    const rows = new Set((yield* equipment.here(projectId, threadId)).map(({ row }) => row));
    return (yield* clusters.list).filter(({ id }) => rows.has(id));
  });
  const reach = Effect.fnUntraced(function* (name: string) {
    const all = yield* here;
    const { threadId } = yield* Caller;
    const cluster = all.find((one) => one.name === name);
    const reached = cluster && (yield* clusters.reach(cluster.id, threadId));
    return (
      reached ??
      (yield* Tool.failed(
        `There is no cluster ${name} here. There are: ${all.map((one) => one.name).join(", ") || "none"}`,
      ))
    );
  });

  return {
    here,
    /** Does something with a cluster that the agent has. */
    on: <A, R>(name: string, use: (reached: Reached) => Effect.Effect<A, ClusterRefusal | Tool.ToolFailure, R>) =>
      Effect.flatMap(reach(name), (reached) => told(reached, use(reached))),
  };
});
export type Kit = Effect.Success<typeof makeKit>;

export const action = (name: string, does: string, detailAs?: PluginAction["detailAs"]) =>
  PluginTool.makeAction({ plugin: PLUGIN, name, does, ...(detailAs === undefined ? {} : { detailAs }) });

/** What permissions call one: `home/shop/Deployment/web`. They can speak of all of its namespace, and of its cluster. */
export const targetOf = ({ cluster }: Pick<Reached, "cluster">, ref: Ref): Pick<Intent, "target" | "group"> => ({
  target: `${cluster.name}/${nameOf(ref)}`,
  group: [...(ref.namespace === undefined ? [] : [`${cluster.name}/${ref.namespace}`]), cluster.name],
});
