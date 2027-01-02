import { usePolicies } from "@loft/client/queries/lists";
import type { Thing } from "@loft/domain/Permission";
import type { Project } from "@loft/domain/Project";
import { policyOfProject, savingRules } from "@loft/domain/projectRules";
import { useState } from "react";

import { PolicyDialog } from "#/components/permissions/PolicyDialog.tsx";

export interface NewRuleDialogProps {
  readonly project: Project;
  readonly things: ReadonlyArray<Thing>;
  readonly onClose: () => void;
}

/** The rules of a project with one more that allows these, which holds only once the person saves it. */
export function NewRuleDialog({ project, things, onClose }: NewRuleDialogProps) {
  const policies = usePolicies();
  const [{ policy, wanted }] = useState(() =>
    savingRules(policies, project, [
      ...things.map((thing) => ({ thing, word: "allow" }) as const),
      ...(policyOfProject(policies, project)?.lines ?? []),
    ]),
  );
  return <PolicyDialog policy={policy} prepared={wanted} onClose={onClose} />;
}
