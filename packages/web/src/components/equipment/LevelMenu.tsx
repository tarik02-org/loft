import { LEVEL_HINTS, LEVELS, levelsOf } from "@loft/client/equipment/equipment";
import { useGeneralSettings } from "@loft/client/queries/settings";
import { useEquipmentLists } from "@loft/client/queries/together";
import { Level } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { changedBy } from "@loft/domain/SettingsChange";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import {
  Menu,
  MenuGroup,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@loft/ui/menu";
import * as Schema from "effect/Schema";
import { GaugeIcon } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";

type Leveled = Pick<Instance, "usual" | "zones" | "group" | "projectId"> & { readonly ref: string };

export interface LevelChoice {
  readonly usual: Level;
  /** Nothing where a preset says it, which general settings do not change. */
  readonly choose: ((level: Level | undefined) => void) | undefined;
  /** What it would be if general settings said nothing of just this; nothing if they do not. */
  readonly otherwise: Level | undefined;
  /** Where it is said for zones and projects too. */
  readonly goToSettings: () => void;
}

export interface LevelChoices {
  readonly choiceOf: (of: Leveled) => LevelChoice;
  /** Why the last change was not kept. */
  readonly problem: { readonly message: string } | null;
}

/** How usual things are where no zone and no project says otherwise, which general settings keep. */
export function useLevelChoices(): LevelChoices {
  const lists = useEquipmentLists();
  const { shown, local, change, problem } = useGeneralSettings();
  const openSettings = useOpenSettings();
  const choiceOf = (of: Leveled): LevelChoice => {
    const { usual, source } = levelsOf(lists, of);
    const without = changedBy(local, { equipment: { [of.ref]: null } });
    return {
      usual,
      choose:
        source?.enforced === true
          ? undefined
          : (level) => {
              change(changedBy(shown, { equipment: { [of.ref]: level ?? null } }));
            },
      otherwise:
        local.equipment?.[of.ref] === undefined ? undefined : levelsOf({ ...lists, settings: without }, of).usual,
      goToSettings: () => {
        openSettings("general", of.ref);
      },
    };
  };
  return { choiceOf, problem };
}

const ALL = Level.literals;
const isLevel = Schema.is(Level);

interface LevelMenuProps {
  readonly choice: LevelChoice;
  /** The button that says the level. */
  readonly render: ReactElement<ComponentProps<"button">>;
}

/** Changes in place how usual something is everywhere. What is set apart for a zone or a project is in the settings. */
export function LevelMenu({ choice: { usual, choose, otherwise, goToSettings }, render }: LevelMenuProps) {
  const label = `For agents: ${LEVELS[usual]}`;
  if (choose === undefined) {
    return <render.type {...render.props} aria-label={label} onClick={goToSettings} />;
  }
  return (
    <Menu>
      <MenuTrigger aria-label={label} render={render} />
      <MenuPopup align="start" className="w-72">
        <MenuGroup heading="Everywhere">
          <MenuRadioGroup
            value={usual}
            onValueChange={(next: unknown) => {
              if (isLevel(next)) {
                choose(next);
              }
            }}
          >
            {ALL.map((level) => (
              <MenuRadioItem key={level} value={level} closeOnClick>
                {LEVELS[level]}
                <span className="block text-xs text-muted-foreground">{LEVEL_HINTS[level]}</span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        {otherwise !== undefined && (
          <MenuItem
            onClick={() => {
              choose(undefined);
            }}
          >
            <MenuItemLabel>Reset</MenuItemLabel>
            <MenuItemDetail>{LEVELS[otherwise]}</MenuItemDetail>
          </MenuItem>
        )}
        <MenuItem onClick={goToSettings}>
          <MenuItemLabel>For a zone or a project…</MenuItemLabel>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** The same in the menu of a row. */
export const levelEntry = ({ usual, choose, otherwise, goToSettings }: LevelChoice): MenuEntry =>
  choose === undefined
    ? { label: "For agents…", detail: LEVELS[usual], icon: GaugeIcon, onSelect: goToSettings }
    : {
        label: "For agents everywhere",
        icon: GaugeIcon,
        items: [
          ...ALL.map((level) => ({
            label: LEVELS[level],
            isChecked: level === usual,
            onSelect: () => {
              choose(level);
            },
          })),
          ...(otherwise === undefined
            ? []
            : [
                {
                  label: "Reset",
                  detail: LEVELS[otherwise],
                  onSelect: () => {
                    choose(undefined);
                  },
                },
              ]),
          { label: "For a zone or a project…", onSelect: goToSettings },
        ],
      };
