import type { ComesUp, Panel, Panels } from "@loft/domain/Panels";
import type { TabKind } from "@loft/plugin/client/Tab";
import * as Record from "effect/Record";

import { CONVERSATION } from "#/tabs/placement.ts";

// What a person says in the settings of how tabs open, over what a kind says itself.

export const USUAL_PANELS: Panels = {};

/** Threads are what all else is arranged around. */
export const canChooseArea = ({ name }: TabKind): boolean => name !== CONVERSATION;

/** A kind as the person wants it. */
export function kindAs(kind: TabKind, { kinds }: Panels): TabKind {
  const said = kinds?.[kind.name];
  return said === undefined
    ? kind
    : {
        ...kind,
        area: (canChooseArea(kind) ? said.area : undefined) ?? kind.area,
        isMaximized: said.isMaximized ?? kind.isMaximized,
      };
}

const USUALLY: ComesUp = "behind";

/** What becomes of one that nobody has pressed, but for the switch for all. */
export const comesUpAs = ({ name }: TabKind, { kinds }: Panels): ComesUp => kinds?.[name]?.comesUp ?? USUALLY;

export const comesUp = (kind: TabKind, panels: Panels): ComesUp =>
  panels.isQuiet === true ? "off" : comesUpAs(kind, panels);

/** Says something of a kind, or nothing any more. What is as usual is not kept, so it follows what is usual later. */
export function withPanel(panels: Panels, kind: TabKind, change: Panel | undefined): Panels {
  const { kinds = {} } = panels;
  const others = Record.remove(kinds, kind.name);
  const said = change === undefined ? {} : { ...kinds[kind.name], ...change };
  const usual: Required<Panel> = { area: kind.area, isMaximized: kind.isMaximized, comesUp: USUALLY };
  const { area, isMaximized, comesUp: up } = said;
  const own: Panel = {
    ...(area === undefined || area === usual.area ? {} : { area }),
    ...(isMaximized === undefined || isMaximized === usual.isMaximized ? {} : { isMaximized }),
    ...(up === undefined || up === usual.comesUp ? {} : { comesUp: up }),
  };
  return { ...panels, kinds: Object.keys(own).length === 0 ? others : { ...others, [kind.name]: own } };
}
