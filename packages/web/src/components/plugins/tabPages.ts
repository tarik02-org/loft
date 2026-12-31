import type { TabAddress } from "@loft/plugin/client/Tab";
import * as UrlPath from "@loft/utils/UrlPath";
import { createContext } from "react";

/** Whether each tab is a page here, as there is no project: one that cannot be a page is not opened. */
export const TabsArePagesContext = createContext(false);

/** Where a plugin's tab is as a page of its own. What it is of is in the address, so that it can be gone back to. */
export const pageOf = ({ plugin, tab, params }: TabAddress) =>
  ({
    to: "/tabs/$plugin/$tab",
    params: { plugin, tab },
    search: { of: JSON.stringify(params) === "{}" ? undefined : params },
  }) as const;
export const pathOf = ({ plugin, tab }: Pick<TabAddress, "plugin" | "tab">): string =>
  UrlPath.make`/tabs/${plugin}/${tab}`;
