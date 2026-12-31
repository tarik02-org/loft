import type { DockviewPanelApi } from "dockview-react";

/** The addresses outside of Loft of what tabs show, as these are drawn: a plugin knows it where it says its title. */
const links = new WeakMap<DockviewPanelApi, string>();

export const linkOf = (tab: DockviewPanelApi | undefined): string | undefined =>
  tab === undefined ? undefined : links.get(tab);

/** Until what this answers is called. */
export const keepLink = (tab: DockviewPanelApi, link: string): (() => void) => {
  links.set(tab, link);
  return () => {
    links.delete(tab);
  };
};
