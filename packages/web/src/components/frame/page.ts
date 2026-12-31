import type { SettingsPageName } from "@loft/domain/SettingsPlace";
import type { SettingsPage, SettingsThing, SettingsThingsProps } from "@loft/plugin/web/SettingsPage";
import type { ComponentType } from "react";

/** A page of the app's own. It stands beside its component, so that what is shown is what is found. */
export interface OwnPage extends SettingsPage {
  /** What links call it. */
  readonly name: SettingsPageName;
  /** Whether it shows what a zone says, once one is chosen. All else on its page is the same everywhere. */
  readonly isByPlace?: true;
  /** Whether it lists for a zone what can be used there, though it is the same everywhere. */
  readonly isUsedInZones?: true;
}

/** The row that a link to a part of a page means when it names none. */
export const partKey = (name: string) => `page:${name}`;

/** What a person has on a page, where a list of the app tells it. */
export const thingsOf = <List>(
  useList: () => List,
  tell: (list: List) => ReadonlyArray<SettingsThing>,
): ComponentType<SettingsThingsProps> =>
  function ListedThings({ children }) {
    return children(tell(useList()));
  };
