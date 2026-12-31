import { useEnvironmentProviders, useTemplates } from "@loft/client/queries/lists";
import type { Template } from "@loft/domain/Template";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { BoxesIcon, LaptopIcon, SquareTerminalIcon } from "lucide-react";

export const NEW_WAYS = {
  ssh: { title: "Over SSH…", icon: SquareTerminalIcon },
  link: { title: "With Loft Link…", icon: LaptopIcon },
} as const;
/** How an environment comes that is there already: Loft reaches it, or it calls by itself. A dialog asks for the rest. */
export type NewWay = keyof typeof NEW_WAYS;
export const WAYS: ReadonlyArray<NewWay> = ["ssh", "link"];

/** What stands beside the name of a template: a press on it makes one, without asking for anything. */
export const OF_TEMPLATE = { detail: "Sandbox", icon: BoxesIcon } as const;
export const NOT_MADE = "Couldn't create the sandbox";

/** The templates that somebody could make a sandbox from now. */
export function useOfferedTemplates(zoneId: ZoneId | undefined): ReadonlyArray<Template> {
  const providers = useEnvironmentProviders();
  return useTemplates().filter(
    (one) =>
      providers.some(({ id, isOff }) => id === one.provider && isOff !== true) &&
      (zoneId === undefined || isIn(one.zones, zoneId)),
  );
}

/** A menu that makes a sandbox by one press. */
export const templateEntries = (
  templates: ReadonlyArray<Template>,
  onMake: (template: Template) => void,
): ReadonlyArray<MenuEntry> =>
  templates.map((template) => ({
    label: template.name,
    icon: OF_TEMPLATE.icon,
    onSelect: () => {
      onMake(template);
    },
  }));

export const wayEntries = (onWay: (way: NewWay) => void): ReadonlyArray<MenuEntry> =>
  WAYS.map((way) => ({
    label: NEW_WAYS[way].title,
    icon: NEW_WAYS[way].icon,
    onSelect: () => {
      onWay(way);
    },
  }));
