import type { Project } from "@loft/domain/Project";
import type { TabAddress } from "@loft/plugin/client/Tab";

import { useItem, useOtherAccount } from "../client/coding.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { IssueTab } from "./IssueTab.tsx";
import { PullTab } from "./PullTab.tsx";

interface ItemTabProps {
  readonly of: ItemRef;
  /** None on a page of its own. */
  readonly project: Project | undefined;
  readonly shown: boolean;
  /** For what it speaks of. */
  readonly open: (ref: ItemRef) => TabAddress;
  readonly become: (next: TabAddress) => void;
}

export function ItemTab({ of, project, shown, open, become }: ItemTabProps) {
  // They are asked for by the tab itself, and only looked at here.
  const { error } = useItem(of, false);
  useOtherAccount(of, error, (accountId) => {
    become(open({ ...of, accountId }));
  });
  return of.kind === "pull" ? (
    <PullTab of={of} project={project} shown={shown} />
  ) : (
    <IssueTab of={of} project={project} shown={shown} open={open} />
  );
}
