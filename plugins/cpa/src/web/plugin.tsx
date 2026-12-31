import { Entries } from "@loft/plugin/web/Entries";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Effect from "effect/Effect";
import { KeyRoundIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { PLUGIN } from "../CpaRpcs.ts";
import { KeyDialog } from "./KeyDialog.tsx";
import { makeClient, within } from "./keys.ts";

export const cpaWebPlugin = WebPlugin.make({
  id: PLUGIN,
  name: "CLIProxyAPI",
  description: "Limits of the accounts behind a CLIProxyAPI.",
  layer: Entries.addMade(
    Effect.map(makeClient, (client) => ({
      at: "provider",
      label: "Management key…",
      icon: KeyRoundIcon,
      Dialog: (props: ComponentProps<typeof KeyDialog>) => within(client)(<KeyDialog {...props} />),
    })),
  ),
});

export default cpaWebPlugin;
