import type { Line } from "@loft/domain/Permission";
import type { Policy, PolicyId, SavePolicy } from "@loft/domain/Policy";
import type { Project } from "@loft/domain/Project";
import { savingRules } from "@loft/domain/projectRules";
import type { PolicySaved } from "@loft/domain/projectRules";
import { ask } from "@loft/plugin/host/ask";
import * as Effect from "effect/Effect";

import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { queries, usePolicies } from "#/queries/lists.ts";
import { sayingEverywhere } from "#/settings/everywhere.ts";
import type { SaidOfThings } from "#/settings/everywhere.ts";

/** Creates it, or changes the one that is there. */
export const useSavePolicy = () =>
  useChange(
    ({ policy, wanted }: { readonly policy: Policy | undefined; readonly wanted: SavePolicy }) =>
      policy === undefined
        ? loft["policies.create"](wanted)
        : loft["policies.update"]({ policyId: policy.id, ...wanted }),
    { reads: [KEYS.policies] },
  );

const saved = ({ policy, wanted }: PolicySaved) =>
  wanted !== undefined
    ? policy === undefined
      ? Effect.asVoid(loft["policies.create"](wanted))
      : Effect.asVoid(loft["policies.update"]({ policyId: policy.id, ...wanted }))
    : policy === undefined
      ? Effect.void
      : loft["policies.remove"]({ policyId: policy.id });

/** Has a project have these rules. */
export const useSayRules = (project: Pick<Project, "id" | "name">) =>
  useChange(
    // By what there is once the change before has ended: that may have made the policy.
    (lines: ReadonlyArray<Line>) =>
      saved(savingRules(queryClient.getQueryData(queries.policies.queryKey) ?? [], project, lines)).pipe(ask),
    { reads: [KEYS.policies], scope: `rules of ${project.id}` },
  );

/** Says something everywhere from beside a thing: in the policies that speak of it already, or in one of that name. */
export const useSayEverywhere = (name: string) => {
  const policies = usePolicies();
  return useChange(
    (said: ReadonlyArray<SaidOfThings>) =>
      Effect.forEach(sayingEverywhere(policies, name, said), saved, { discard: true }).pipe(ask),
    { reads: [KEYS.policies] },
  );
};

export const useRemovePolicy = () =>
  useChange((policyId: PolicyId) => loft["policies.remove"]({ policyId }), { reads: [KEYS.policies] });
