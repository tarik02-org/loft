import type { PluginItemKind } from "@loft/domain/Plugin";
import type { PluginItem } from "@loft/domain/Thread";
import type { ItemNews } from "@loft/plugin/ItemKind";
import { createStore, useStore } from "zustand";

/** Of the kinds of items that are news of something. */
type PluginNews = ReadonlyMap<PluginItemKind, ItemNews>;

const news = createStore<PluginNews>(() => new Map());

/** Those of the plugins that run. Rows are made by it, so whoever makes them asks for it. */
export const usePluginNews = (): PluginNews => useStore(news);
/** What an item is news of, by a name that only its kind understands; nothing where that is not known. */
export const newsOf = (item: PluginItem): string | undefined => {
  const about = news.getState().get(item.kind)?.about(item);
  return about === undefined ? undefined : `${item.kind} ${about}`;
};

export function showNewsOf(
  kinds: ReadonlyArray<{ readonly kind: PluginItemKind; readonly news?: ItemNews | undefined }>,
): void {
  news.setState(
    new Map(kinds.flatMap(({ kind, news: own }) => (own === undefined ? [] : [[kind, own] as const]))),
    true,
  );
}
