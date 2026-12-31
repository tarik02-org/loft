import { useThreadId } from "@loft/client/thread/longParts";
import type { Request } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { lookedOf } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

/** That what a thread asks goes somewhere else too, at its message field. */
export const AsksSigns = ({ threadId }: { readonly threadId: ThreadId }) =>
  lookedOf(usePlugins().contributed, "asks").map(({ plugin, key, thing: { Sign } }) => (
    <PluginBoundary key={key} plugin={plugin} instead={null}>
      <Sign threadId={threadId} />
    </PluginBoundary>
  ));

/** The same on the card of one thing that waits. */
export function AlsoAsked({ request }: { readonly request: Request }) {
  const threadId = useThreadId();
  return lookedOf(usePlugins().contributed, "asks").map(({ plugin, key, thing: { Also } }) => (
    <PluginBoundary key={key} plugin={plugin} instead={null}>
      <Also threadId={threadId} request={request} />
    </PluginBoundary>
  ));
}
