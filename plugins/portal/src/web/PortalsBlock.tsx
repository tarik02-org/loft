import type { Project } from "@loft/domain/Project";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { GlanceRow, GlanceRows } from "@loft/ui/glance";
import { useNow } from "@loft/ui/useNow";
import { ExternalLinkIcon, XIcon } from "lucide-react";

import { isOver } from "../Portal.ts";
import { useClosePortal, usePortals } from "../client/portals.ts";
import { leftOf } from "../client/words.ts";
import { AUDIENCES } from "../words.ts";
import { copyEntry, iconOf, openPortal } from "./opening.ts";

/** Beside a thread, at a glance: the portals of its project. */
export function PortalsBlock({ project }: { readonly project: Project }) {
  const now = useNow();
  const close = useClosePortal();
  const rows = usePortals()
    .filter((portal) => portal.projectId === project.id && !isOver(portal, now))
    .map((portal) => ({ portal, Icon: iconOf(portal) }))
    .map(({ portal, Icon }) => (
      <ContextMenu
        key={portal.id}
        entries={() => [
          {
            label: "Open",
            icon: ExternalLinkIcon,
            onSelect: () => {
              openPortal(portal);
            },
          },
          copyEntry(portal),
          "separator",
          {
            label: "Close",
            icon: XIcon,
            destructive: true,
            onSelect: () => {
              close.mutate(portal.id, { failed: `Couldn't close the portal ${portal.name}` });
            },
          },
        ]}
        render={
          <GlanceRow
            icon={<Icon aria-hidden />}
            tip={[
              new URL(portal.url).host,
              ...(portal.target._tag === "Craft" ? ["Craft"] : []),
              AUDIENCES[portal.audience],
            ].join("\n")}
            detail={leftOf(portal, now)}
            onClick={() => {
              openPortal(portal);
            }}
          />
        }
      >
        {portal.name}
      </ContextMenu>
    ));
  return <GlanceRows rows={rows} of="portals" />;
}
