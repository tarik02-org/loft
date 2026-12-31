import type { PluginId } from "@loft/domain/Plugin";
import type * as Thread from "@loft/domain/Thread";
import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";

import type { Notice } from "#/notices/notice.ts";
import { turnPlugin, usePluginInfos } from "#/plugins/plugins.ts";
import { useEngineNames } from "#/queries/engineNames.ts";

/**
 * For a thread whose agent ran with a plugin that is not here any more, or that came along with Loft and nobody has turned
 * on. `wasAsked`: while it was not. It has no acts where the plugin has to be added, as each app has its own way to that.
 */
export function useGone({ engine }: Pick<Thread.Thread, "engine">, wasAsked: boolean): Notice | undefined {
  const infos = usePluginInfos();
  const nameOf = useEngineNames();
  // The plugin of an engine has the same ID.
  const info = infos?.find(({ id }) => String(id) === engine);
  const turn = useChanging((id: PluginId) => turnPlugin(id, true));
  if (engine === null || infos === undefined || (info !== undefined && info.comesAlong !== true)) {
    return undefined;
  }
  return {
    kind: "gone",
    id: "gone",
    tone: "warning",
    title: info === undefined ? `${nameOf(engine)} is no longer available` : `${info.name} is turned off`,
    // Nobody sees the message in the conversation before an agent has it.
    detail: wasAsked ? "Your message is waiting for it." : undefined,
    ...(info && {
      acts: [
        {
          label: "Turn on",
          look: "first",
          isOff: turn.isPending,
          run: () => {
            turn.mutate(info.id, { failed: SHOWN_HERE });
          },
        },
      ],
    }),
  };
}
