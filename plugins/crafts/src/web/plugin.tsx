import { showHidden } from "@loft/domain/hiddenText";
import { Blocks } from "@loft/plugin/web/Blocks";
import { Entries } from "@loft/plugin/web/Entries";
import { Items, makeItemRow } from "@loft/plugin/web/Item";
import { TabKinds } from "@loft/plugin/web/Tab";
import { Tabs } from "@loft/plugin/client/Tabs";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ShapesIcon } from "lucide-react";

import { SHOWN, isPage } from "../Craft.ts";
import { Client, within } from "../client/crafts.ts";
import { craftsClient } from "../client/plugin.ts";
import { CraftEntries } from "../contract/CraftEntries.ts";
import { CRAFT_TAB } from "../client/tabs.ts";
import { AskedEntry, makeEntries } from "./entries.tsx";
import { Offering, makeCraftTab } from "./tabs.tsx";

/** Pages that agents make: in tabs, and in the conversation where they were shown. */
export const craftsWebPlugin = WebPlugin.drawn(craftsClient, {
  gives: [CraftEntries],
  layer: Layer.unwrap(
    Effect.gen(function* () {
      const inCrafts = within(yield* Client);
      const { add, here } = yield* makeEntries();
      return Layer.mergeAll(
        Layer.succeed(CraftEntries, { add }),
        TabKinds.add(makeCraftTab(inCrafts, here)),
        Blocks.add({
          at: "project.open",
          body: ({ project }) =>
            inCrafts(
              <>
                <Offering key={project.id} projectId={project.id} />
                <AskedEntry asked={here.asked} />
              </>,
            ),
        }),
        Entries.add({
          at: "file",
          label: "Show as a page",
          icon: ShapesIcon,
          isFor: ({ path }) => isPage(path),
          run: Effect.fn(function* (file) {
            const tabs = yield* Tabs;
            yield* tabs.open(CRAFT_TAB.at(file));
          }),
        }),
        Items.add(
          makeItemRow(SHOWN, ({ data: { file, title, version }, children }) =>
            children({
              icon: <ShapesIcon aria-hidden className="size-4 text-icon-muted" />,
              title: showHidden(title),
              summary: `${PosixPath.name(file.path)}${version === 1 ? "" : ` · Version ${version}`}`,
              isCard: true,
              tab: CRAFT_TAB.at(file),
            }),
          ),
        ),
      );
    }),
  ),
});

export default craftsWebPlugin;
