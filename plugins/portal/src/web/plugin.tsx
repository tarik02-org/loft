import { CraftEntries } from "@loft/plugin-crafts/contract/CraftEntries";
import { PortEntries } from "@loft/plugin-aperture/contract/PortEntries";
import { Blocks } from "@loft/plugin/web/Blocks";
import { Pages } from "@loft/plugin/web/Pages";
import { makeTab, TabKinds } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DoorOpenIcon } from "lucide-react";

import { portalClient } from "../client/plugin.ts";
import { Client, within } from "../client/portals.ts";
import { ENTER_TAB } from "../client/tabs.ts";
import { PortalsBlock } from "./PortalsBlock.tsx";
import { PARTS, PortalsFound } from "./PortalsFound.tsx";
import { WithDomain } from "./WithDomain.tsx";

const PortalsPage = later(() => import("./PortalsPage.tsx").then((file) => file.PortalsPage));
const Enter = later(() => import("./Enter.tsx").then((file) => file.Enter));
const PortalDialog = dialogLater(() => import("./PortalDialog.tsx").then((file) => file.PortalDialog));

/** Portals in the app: their page in the settings, beside a thread, and at the ports that a browser may reach. */
export const portalWebPlugin = WebPlugin.drawn(portalClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) => {
      const inPortal = within(client);
      return Layer.mergeAll(
        Pages.add({
          at: "settings",
          about: "access",
          title: "Portal",
          icon: DoorOpenIcon,
          words: "public address domain share expose tunnel dev server preview",
          parts: Object.values(PARTS),
          Things: (props) => inPortal(<PortalsFound {...props} />),
          body: () => inPortal(<PortalsPage />),
        }),
        Blocks.add({
          at: "glance",
          id: "portals",
          title: "Portals",
          icon: DoorOpenIcon,
          order: 460,
          body: ({ project }) => inPortal(<PortalsBlock project={project} />),
        }),
        PortEntries.addWhileThere({
          label: "Open a portal…",
          icon: DoorOpenIcon,
          Dialog: (props) => inPortal(<PortalDialog {...props} />),
        }),
        CraftEntries.addWhileThere({
          label: "Share…",
          icon: DoorOpenIcon,
          IsThere: ({ children }) => inPortal(<WithDomain>{children}</WithDomain>),
          Dialog: ({ projectId, craftId, title, onClose }) =>
            inPortal(<PortalDialog projectId={projectId} craft={{ id: craftId, title }} onClose={onClose} />),
        }),
        TabKinds.add(
          makeTab(ENTER_TAB, {
            render: ({ params }) => inPortal(<Enter {...params} />),
            page: ({ params }) => inPortal(<Enter {...params} />),
            Label: ({ children }) => children({ title: "Portal", icon: <DoorOpenIcon className="size-3.5" /> }),
          }),
        ),
      );
    }),
  ),
});

export default portalWebPlugin;
