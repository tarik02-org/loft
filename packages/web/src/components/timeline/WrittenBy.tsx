import { calledOf, placeOf } from "@loft/domain/Who";
import type { Known } from "@loft/domain/Who";
import { showHidden } from "@loft/domain/hiddenText";
import { BotMark } from "@loft/ui/parts";
import type { ReactNode } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { lookedOf } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

/** Who wrote a message in a service outside: as that says it, or as a plugin that knows them does. */
export function WrittenBy({ writer }: { readonly writer: Known }): ReactNode {
  const { contributed, infos = [] } = usePlugins();
  // Until it is known which plugins there are, nobody is shown its ID.
  const service = infos.flatMap(({ id, name }) => (id === writer.service ? [name] : []));
  const plain = (
    <span className="flex max-w-1/2 min-w-0 shrink-0 items-baseline gap-1.5">
      <span className="truncate font-medium">{showHidden(calledOf(writer))}</span>
      {writer.isBot === true && <BotMark />}
      <span className="truncate text-xs text-muted-foreground">
        {[...new Set([...service, showHidden(placeOf(writer))])].join(", ")}
      </span>
    </span>
  );
  return lookedOf(contributed, "writer").reduce<ReactNode>(
    (drawn, { plugin, key, thing: { View } }) => (
      <PluginBoundary key={key} plugin={plugin} instead={drawn}>
        <View writer={writer}>{drawn}</View>
      </PluginBoundary>
    ),
    plain,
  );
}
