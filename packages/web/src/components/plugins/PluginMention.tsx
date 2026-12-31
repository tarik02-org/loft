import type { Mention, PluginTarget } from "@loft/domain/Mention";
import type { MentionLook, RenderPluginMention } from "@loft/ui/MentionChip";
import { PuzzleIcon } from "lucide-react";
import type { ReactNode } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { mentionOf, usePlugins } from "#/plugins/plugins.ts";

/** How something of a plugin looks in a message. Without its plugin it stays what the message calls it. */
function PluginMention({
  mention,
  children,
}: {
  readonly mention: PluginTarget & Pick<Mention, "label">;
  readonly children: (look: MentionLook) => ReactNode;
}) {
  const { infos, contributed } = usePlugins();
  const known = mentionOf(contributed, mention);
  const name = infos?.find(({ id }) => id === mention.plugin)?.name ?? mention.plugin;
  const without = (problem: string) => children({ title: mention.label, icon: <PuzzleIcon />, problem });
  if (known === undefined) {
    return without(`From the plugin ${name}, which isn't running`);
  }
  return (
    <PluginBoundary plugin={mention.plugin} instead={without(`The plugin ${name} stopped working`)}>
      <known.Label id={mention.id} written={mention.label}>
        {children}
      </known.Label>
    </PluginBoundary>
  );
}

export const renderPluginMention: RenderPluginMention = (mention, draw) => (
  <PluginMention mention={mention}>{draw}</PluginMention>
);
