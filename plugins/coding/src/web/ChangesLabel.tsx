import type { ProjectId } from "@loft/domain/Project";
import { showHidden } from "@loft/domain/hiddenText";
import type { TabLabel } from "@loft/plugin/web/Tab";
import { useIsPhone } from "@loft/ui/useIsPhone";
import * as PosixPath from "@loft/utils/PosixPath";
import { GitBranchIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { Checkout } from "../Changes.ts";
import { useChanges, useCheckouts } from "../client/changes.ts";

interface ChangesLabelProps {
  readonly projectId: ProjectId;
  readonly children: (label: TabLabel) => ReactNode;
}

export const CHANGES_LABEL: TabLabel = { title: "Changes", icon: <GitBranchIcon className="size-3.5 shrink-0" /> };
/** Over the tab on a phone. */
const over = (below: string): TabLabel => ({ ...CHANGES_LABEL, head: { title: CHANGES_LABEL.title, below } });

/** What the tab is called. On a phone it says there what is checked out, as there is no room for it below. */
export function ChangesLabel({ projectId, children }: ChangesLabelProps) {
  const isPhone = useIsPhone();
  const checkouts = useCheckouts(projectId, isPhone).data ?? [];
  const [only] = checkouts.length === 1 ? checkouts : [];
  return isPhone && only !== undefined ? (
    <OnBranch checkout={only}>{children}</OnBranch>
  ) : (
    children(checkouts.length > 1 ? over(`${checkouts.length} repositories`) : CHANGES_LABEL)
  );
}

function OnBranch({ checkout, children }: Pick<ChangesLabelProps, "children"> & { readonly checkout: Checkout }) {
  const branch = useChanges(checkout.id, { since: "commit", counted: "all" }, true).data?.branch;
  const name = PosixPath.name(checkout.path);
  return children(over(branch === undefined || branch === null ? name : showHidden(branch)));
}
