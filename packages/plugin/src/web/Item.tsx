import type { PluginItemKind } from "@loft/domain/Plugin";
import type { PluginItem } from "@loft/domain/Thread";
import * as Option from "effect/Option";
import { useMemo } from "react";
import type { ComponentType, ReactNode } from "react";

import type { ItemKind, ItemNews } from "../ItemKind.ts";
import { Opening } from "../Opening.ts";
import type { TabAddress } from "../client/Tab.ts";

/** What the row of an item has, which the app draws. Its texts may be strangers', so they are plain. */
export interface ItemLook {
  readonly icon: ReactNode;
  readonly title: string;
  /** Beside the title, for as much as there is room. */
  readonly summary: string;
  /** Below, once it is opened. Texts to be found with the find bar are in elements with `data-find`. */
  readonly details?: ReactNode;
  /** What a click on the row opens. */
  readonly tab?: TabAddress;
  /**
   * Draws a card in the place of a row, with the summary below the title: for a thing that somebody was given, as files
   * are, and not for something that happened. It has no `details`.
   */
  readonly isCard?: boolean;
}

/** How items of a kind look, as the app knows it. */
export interface ItemRow {
  readonly kind: PluginItemKind;
  readonly news?: ItemNews;
  /** Draws `children` with it; with nothing where the item cannot be read any more, and its plain text is shown. */
  readonly Look: ComponentType<{
    readonly item: PluginItem;
    readonly children: (look: ItemLook | undefined) => ReactNode;
  }>;
}

/** How items that the plugin puts into threads look. Without it, their plain text is shown. */
export class Items extends Opening<Items, ItemRow>()("@loft/plugin/web/Items") {}

type LookOf<Data> = ComponentType<{ readonly data: Data; readonly children: (look: ItemLook) => ReactNode }>;

export const makeItemRow = <Data,>(kind: ItemKind<Data>, Look: LookOf<Data>): ItemRow => ({
  kind: kind.id,
  ...(kind.news === undefined ? {} : { news: kind.news }),
  Look: function ItemOfKind({ item, children }) {
    const data = useMemo(() => kind.read(item), [item]);
    return Option.isNone(data) ? children(undefined) : <Look data={data.value}>{children}</Look>;
  },
});
