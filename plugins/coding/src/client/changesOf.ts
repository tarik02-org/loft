import type { ChangesOf } from "@loft/domain/LineComment";
import { renderMention } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { useMemo } from "react";

import { useForgeOf } from "./coding.ts";
import { shortCommit, shortNameOf } from "../contract/Forge.ts";
import type { Commit, Pull } from "../contract/Forge.ts";
import { mentionOf, mentionOfCommit } from "../mention.ts";

const PLUGIN = PluginId.make("coding");

/** `label` is what those that are led there read, and is not looked at. */
export const changesOf = (target: ReturnType<typeof mentionOf>, label: string): ChangesOf => ({
  _tag: "Mentioned",
  mention: renderMention({ plugin: PLUGIN, ...target, label }),
});

/** The changes of a pull request, as a comment on their lines says whose they are. */
export function useChangesOf({ ref, title }: Pick<Pull, "ref" | "title">): ChangesOf {
  const { forge } = useForgeOf(ref);
  const label = `${shortNameOf(ref, forge)} ${title}`;
  return useMemo(() => changesOf(mentionOf(ref), label), [ref, label]);
}

export function useChangesOfCommit({ ref, id, title }: Pick<Commit, "ref" | "id" | "title">): ChangesOf {
  const label = `${shortCommit(id)} ${title}`;
  return useMemo(() => changesOf(mentionOfCommit(ref), label), [ref, label]);
}
