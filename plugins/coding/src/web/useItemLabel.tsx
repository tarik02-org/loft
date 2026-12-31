import type { Mention } from "@loft/domain/Mention";
import { CircleDotIcon, GitPullRequestArrowIcon } from "lucide-react";

import { useForgeOf, useItem, useLinksTo } from "../client/coding.ts";
import { ITEM } from "../client/tabs.ts";
import { shortNameOf } from "../contract/Forge.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { mentionOf } from "../mention.ts";
import { StateIcon, lookOf } from "./presentation.tsx";

/** For what no host was asked about: it may be over long ago. */
const NOT_KNOWN = {
  pull: { label: "Pull request", icon: GitPullRequestArrowIcon, tone: "text-muted-foreground" },
  issue: { label: "Issue", icon: CircleDotIcon, tone: "text-muted-foreground" },
} as const;

/** `written` is what it is called where nothing else is known of it. */
export const useItemLabel = (ref: ItemRef, written?: string) => {
  const links = useLinksTo(ref);
  const { forge } = useForgeOf(ref);
  // One that no thread is about is known here only once it was read.
  const { item, status } = useItem(ref, false);
  const linked = links.find((link) => link.glance !== null)?.glance ?? undefined;
  const glance = item ?? linked;
  const name = shortNameOf(ref, forge);
  return {
    title: glance === undefined ? (written ?? name) : `${name} ${glance.title}`,
    head: { title: name, below: ref.repository },
    link: glance?.url,
    icon: (
      <StateIcon
        look={
          glance === undefined
            ? NOT_KNOWN[ref.kind]
            : lookOf(ref, glance.state, item === undefined ? linked?.status : status)
        }
        className="size-3.5"
      />
    ),
  };
};

/** What a message gets of a row that stands for one: the same as of its tab. */
export const useItemMention = (ref: ItemRef): Mention => ({
  plugin: ITEM.plugin,
  ...mentionOf(ref),
  label: useItemLabel(ref).title,
});
