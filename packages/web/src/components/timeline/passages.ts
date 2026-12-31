import type { PluginId } from "@loft/domain/Plugin";
import { Entries } from "@loft/plugin/web/Entries";
import type { Entry } from "@loft/plugin/web/Entries";
import { Listed } from "@loft/plugin/web/Listed";
import type { Listing } from "@loft/plugin/web/Listed";

import { addedAt } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

interface Added<Thing> {
  readonly plugin: PluginId;
  readonly key: string;
  readonly thing: Thing;
}
export type ListedPassage = Added<Extract<Entry, { readonly at: "passage" }>>;
export type ListedMark = Added<Extract<Listing, { readonly at: "message" }>>;

/** What can be done with a passage of a thread, besides what the app does itself. */
export function usePassages(): ReadonlyArray<ListedPassage> {
  const { contributed } = usePlugins();
  return addedAt(contributed, Entries, "passage");
}

/** What marks messages. */
export function useMessageMarks(): ReadonlyArray<ListedMark> {
  const { contributed } = usePlugins();
  return addedAt(contributed, Listed, "message");
}
