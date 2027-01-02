import { Calls } from "@loft/plugin/client/Calls";
import { makeAdded } from "@loft/plugin/Opening";
import { Blocks } from "@loft/plugin/web/Blocks";
import { Commands } from "@loft/plugin/web/Commands";
import { Connections } from "@loft/plugin/web/Connections";
import { TabKinds } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ApertureIcon, GlobeIcon, PlugIcon } from "lucide-react";

import { createStore } from "zustand";

import { CALLS } from "../client/calls.ts";
import { SHOW_BROWSER } from "../client/commands.ts";
import { PortEntries } from "../contract/PortEntries.ts";
import type { PortEntry } from "../contract/PortEntries.ts";
import { PLUGIN } from "../mention.ts";
import { choicesOf } from "./choices.ts";
import { BrowsersBlock } from "./BrowsersBlock.tsx";
import { Companion } from "./Companion.tsx";
import { PortsBlock } from "./PortsBlock.tsx";
import { ServersKnown } from "./ServersKnown.tsx";
import { makeAperture } from "./aperture.ts";
import { makeTabs } from "./tabs.tsx";

const Servers = later(() => import("./Servers.tsx").then((file) => file.Servers));
const Proxies = later(() => import("./Proxies.tsx").then((file) => file.Proxies));
const AddServer = dialogLater(() => import("./Servers.tsx").then((file) => file.AddServer));

/** Browsers in the app: in tabs, and the servers that have them in the settings. */
export const apertureWebPlugin = WebPlugin.make({
  id: PLUGIN,
  name: "Aperture",
  description: "Browsers in tabs.",
  gives: [PortEntries],
  layer: Layer.unwrap(
    Effect.gen(function* () {
      const { add, changes } = yield* makeAdded<PortEntry>();
      const entries = createStore<ReadonlyArray<PortEntry>>(() => []);
      yield* changes.pipe(
        Stream.runForEach((all) =>
          Effect.sync(() => {
            entries.setState(
              all.map(({ thing }) => thing),
              true,
            );
          }),
        ),
        Effect.forkScoped,
      );
      const aperture = yield* makeAperture();
      const { inAperture, kinds, mentions } = makeTabs(aperture);
      return Layer.mergeAll(
        Layer.succeed(PortEntries, { add }),
        TabKinds.add(...kinds),
        mentions,
        Calls.add(CALLS),
        Commands.add({ command: SHOW_BROWSER }),
        Blocks.add({
          at: "glance",
          id: "browsers",
          title: "Browsers",
          icon: GlobeIcon,
          order: 500,
          body: ({ project }) => inAperture(<BrowsersBlock project={project} />),
        }),
        Blocks.add({
          at: "glance",
          id: "ports",
          title: "Ports",
          icon: PlugIcon,
          order: 450,
          body: ({ project }) => inAperture(<PortsBlock project={project} entries={entries} />),
        }),
        Blocks.add({ at: "project.open", body: ({ project }) => inAperture(<Companion project={project} />) }),
        Connections.add({
          title: "Aperture",
          icon: ApertureIcon,
          words: "browsers chrome web sessions",
          for: "browsers",
          choices: choicesOf(aperture.client),
          Known: (props) => inAperture(<ServersKnown {...props} />),
          Add: (props) => inAperture(<AddServer {...props} />),
          body: () =>
            inAperture(
              <>
                <Servers />
                <Proxies />
              </>,
            ),
        }),
      );
    }),
  ),
});

export default apertureWebPlugin;
