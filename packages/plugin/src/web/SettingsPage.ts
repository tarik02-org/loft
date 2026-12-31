import type { SettingsPart } from "@loft/domain/SettingsPart";
import type { ComponentType, ReactNode } from "react";

import type { Icon } from "./Tab.tsx";

/** Something a person has on a page of the settings, found by its name. */
export interface SettingsThing {
  /** What its row has as `id`. */
  readonly key: string;
  readonly title: string;
  /** What tells it from others with the same name. */
  readonly detail?: string | undefined;
  /** What else it is found by. */
  readonly words?: string | undefined;
}

export interface SettingsCountProps {
  /** Nothing while there is nothing to say. */
  readonly children: (count: number | undefined) => ReactNode;
}

export interface SettingsThingsProps {
  readonly children: (things: ReadonlyArray<SettingsThing>) => ReactNode;
}

/** What stands on a page of the settings, with all that the search finds there. */
export interface SettingsPage {
  readonly title: string;
  readonly icon: Icon;
  /** What else people call it. */
  readonly words?: string;
  /** Its sections and settings, as `settingsParts` makes them, for `SettingsSection` and `SettingsRow`. */
  readonly parts?: ReadonlyArray<SettingsPart>;
  /** Draws `children` with what a person has there. */
  readonly Things?: ComponentType<SettingsThingsProps>;
  /** Draws `children` with how much waits there for the person: a number beside the page in the list. */
  readonly Count?: ComponentType<SettingsCountProps>;
  readonly body: ComponentType;
}

/** The groups that pages of the settings stand in, beside the connections. */
export type SettingsGroup = "app" | "agents" | "access" | "loft";

/**
 * Where people look for a page of a plugin:
 * - a group, for what they look for by itself, such as their notes: it has a page of its own there
 * - `models`: which models there are, and what is known of them
 * - `plugin`: only the plugin itself, which has a page of its own for it
 *
 * What it connects Loft with is said by `Connections`.
 */
export type SettingsTopic = SettingsGroup | "models" | "plugin";
