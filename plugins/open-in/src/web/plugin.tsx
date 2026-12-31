import { Entries } from "@loft/plugin/web/Entries";
import type { EnvironmentPlace, PlaceEntry } from "@loft/plugin/web/Entries";
import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { copyText } from "@loft/ui/copying";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CodeXmlIcon, SquareTerminalIcon } from "lucide-react";

import { editorOf, sshCommandOf } from "../client/editors.ts";
import { openInClient } from "../client/plugin.ts";
import { EditorSettings, SETTINGS } from "./EditorSettings.tsx";
import { keptNow, onChange } from "./kept.ts";
import { OpenInDialog } from "./laterDialogs.ts";
import { openAt } from "./openAt.ts";

/** Phones and tablets have none of these editors. */
const hasEditors = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;

function entriesOf({ environment, path }: EnvironmentPlace): ReadonlyArray<PlaceEntry> {
  const { editor: id, ways } = keptNow();
  const editor = id === null ? undefined : editorOf(id);
  const way = ways[environment.id];
  // A computer with Loft Link may be this one, which only the person can say.
  if (editor === undefined || (environment.target._tag === "Computer" && way === undefined)) {
    return [{ label: `Open in ${editor?.name ?? "an editor"}…`, icon: CodeXmlIcon, Dialog: OpenInDialog }];
  }
  if (editor.id === "ssh") {
    const command = sshCommandOf(environment.name, way);
    if (command === undefined) {
      return [{ label: "Open in SSH…", icon: SquareTerminalIcon, Dialog: OpenInDialog }];
    }
    return [
      {
        label: "Copy SSH command",
        icon: SquareTerminalIcon,
        run: () =>
          Effect.sync(() => {
            copyText(command);
          }),
      },
      // The environment itself has the way to change that. Menus of files and folders are long enough.
      ...(path === undefined ? [{ label: "Open in another way…", icon: CodeXmlIcon, Dialog: OpenInDialog }] : []),
    ];
  }
  return [
    {
      label: `Open in ${editor.name}`,
      icon: CodeXmlIcon,
      run: (place) =>
        Effect.sync(() => {
          openAt(place, editor.id, way);
        }),
    },
    // The environment itself has the way to change that. Menus of files and folders are long enough.
    ...(path === undefined ? [{ label: "Open in another way…", icon: CodeXmlIcon, Dialog: OpenInDialog }] : []),
  ];
}

export const openInWebPlugin = WebPlugin.drawn(openInClient, {
  layer: Layer.unwrap(
    Effect.sync(() =>
      hasEditors()
        ? Layer.mergeAll(
            Entries.add({ at: "place", entriesOf, onChange }),
            Pages.add({
              at: "settings",
              about: "plugin",
              title: "Open in an editor",
              icon: CodeXmlIcon,
              parts: Object.values(SETTINGS),
              body: EditorSettings,
            }),
          )
        : Layer.empty,
    ),
  ),
});

export default openInWebPlugin;
