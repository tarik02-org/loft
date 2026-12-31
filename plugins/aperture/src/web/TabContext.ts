import { createContext, useContext } from "react";

import type { TabRef } from "../Browser.ts";

/** The tab that a workbench shows. */
export const TabContext = createContext<TabRef | undefined>(undefined);

export function useTab(): TabRef {
  const tab = useContext(TabContext);
  if (tab === undefined) {
    throw new Error("This is shown only in a browser");
  }
  return tab;
}
