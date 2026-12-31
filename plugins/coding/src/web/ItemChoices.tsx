import type { TabAddress } from "@loft/plugin/client/Tab";
import { useThreads } from "@loft/plugin/client/known";
import { Tabs } from "@loft/plugin/client/Tabs";
import type { Choice, ChoicesProps } from "@loft/plugin/web/Choice";
import * as Effect from "effect/Effect";
import { GitPullRequestArrowIcon } from "lucide-react";

import type { Glance } from "../Link.ts";
import { useOverview, useSpoken } from "../client/coding.ts";
import { itemKey, nameOf, shortNameOf } from "../contract/Forge.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { StateIcon, lookOf } from "./presentation.tsx";

interface ItemChoicesProps extends ChoicesProps {
  readonly list: TabAddress;
  readonly open: (ref: ItemRef) => TabAddress;
}

/** The pull requests and issues of a project's threads: those that they are about, and others that they spoke of. */
export function ItemChoices({ project, list, open, children }: ItemChoicesProps) {
  const threads = useThreads();
  const { accounts, forgeOf, links } = useOverview();
  const spoken = useSpoken(project.id);
  const here = new Set(threads.filter(({ projectId }) => projectId === project.id).map(({ id }) => id));
  const items = new Map<string, { readonly ref: ItemRef; readonly glance: Glance | null; readonly group: string }>();
  const add = (ref: ItemRef, glance: Glance | null, group: string) => {
    const address = accounts.find(({ id }) => id === ref.accountId)?.address;
    // Several accounts may see the same thing.
    const key = itemKey(address, ref);
    if (!items.has(key)) {
      items.set(key, { ref, glance, group });
    }
  };
  for (const { ref, glance } of links.filter(({ threadId }) => here.has(threadId))) {
    add(ref, glance, "Linked to this thread");
  }
  for (const { ref } of spoken) {
    add(ref, null, "Mentioned here");
  }
  return children([
    {
      id: "all",
      title: "All pull requests and issues",
      icon: <GitPullRequestArrowIcon className="size-4 shrink-0 text-muted-foreground opacity-80" />,
      run: Effect.flatMap(Tabs, (tabs) => tabs.open(list)),
    },
    ...[...items].map(([key, { ref, glance, group }]): Choice => {
      const forge = forgeOf(accounts.find(({ id }) => id === ref.accountId)?.kind);
      return {
        id: key,
        title: glance === null ? nameOf(ref, forge) : `${shortNameOf(ref, forge)} ${glance.title}`,
        detail: glance === null ? undefined : ref.repository,
        words: ref.kind === "pull" ? "pull request" : "issue",
        group,
        icon: <StateIcon look={lookOf(ref, glance?.state ?? "open", glance?.status)} className="size-4" />,
        run: Effect.flatMap(Tabs, (tabs) => tabs.open(open(ref))),
      };
    }),
  ]);
}
