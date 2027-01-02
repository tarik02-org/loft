import { useShortcuts } from "@loft/client/commands/context";
import { isKey } from "@loft/client/commands/keys";
import { OWN_ENTRIES } from "@loft/client/commands/appMenu";
import type { AppMenu, AppMenuEntry, AppMenuPart } from "@loft/domain/Shell";
import {
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "@loft/ui/menu";
import { CheckIcon } from "lucide-react";

interface PartsProps {
  readonly parts: ReadonlyArray<AppMenuPart>;
  readonly onChoose: (entry: AppMenuEntry) => void;
}

interface EntryProps {
  readonly label: string;
  readonly keys: string | undefined;
  readonly isEnabled?: boolean;
  readonly isChecked?: boolean | null;
  readonly onChoose: () => void;
}

const Entry = ({ label, keys, isEnabled = true, isChecked = null, onChoose }: EntryProps) => (
  <MenuItem
    disabled={!isEnabled}
    {...(isChecked === null ? {} : { role: "menuitemcheckbox", "aria-checked": isChecked })}
    onClick={onChoose}
  >
    <MenuItemLabel>{label}</MenuItemLabel>
    {isChecked === true && <CheckIcon aria-hidden />}
    {keys !== undefined && (
      <MenuItemDetail>
        <MenuShortcut>{keys}</MenuShortcut>
      </MenuItemDetail>
    )}
  </MenuItem>
);

/** What is in one menu of the app. */
export function MenuParts({ parts, onChoose }: PartsProps) {
  const { platform, partsOf } = useShortcuts();
  const written = (key: string | null | undefined) =>
    typeof key !== "string" || !isKey(key) ? undefined : partsOf(key).join(platform === "mac" ? "" : "+");

  return parts.map((part, index) => {
    switch (part._tag) {
      case "Separator":
        // A line goes by how many are left after it, as in `ContextMenu`.
        return <MenuSeparator key={`separator ${parts.length - index}`} />;
      case "Submenu":
        return (
          <MenuSub key={part.label}>
            <MenuSubTrigger>
              <MenuItemLabel>{part.label}</MenuItemLabel>
            </MenuSubTrigger>
            <MenuSubPopup>
              <MenuParts parts={part.entries} onChoose={onChoose} />
            </MenuSubPopup>
          </MenuSub>
        );
      case "Own": {
        const { label, key, keyOnMac = key } = OWN_ENTRIES[part.own];
        return (
          <Entry
            key={part.own}
            label={label}
            keys={written(platform === "mac" ? keyOnMac : key)}
            onChoose={() => {
              onChoose(part);
            }}
          />
        );
      }
      case "Command":
        return (
          <Entry
            key={part.id}
            label={part.label}
            keys={written(part.key)}
            isEnabled={part.isEnabled}
            isChecked={part.isChecked}
            onChoose={() => {
              onChoose(part);
            }}
          />
        );
    }
  });
}

interface AppMenusProps {
  readonly menus: ReadonlyArray<AppMenu>;
  readonly onChoose: PartsProps["onChoose"];
}

/** All of them, for the menu of the sidebar: what is of Loft itself stands at its end. */
export const AppMenus = ({ menus, onChoose }: AppMenusProps) => (
  <>
    {menus
      .filter(({ name }) => name !== "Loft")
      .map(({ name, parts }) => (
        <MenuSub key={name}>
          <MenuSubTrigger>
            <MenuItemLabel>{name}</MenuItemLabel>
          </MenuSubTrigger>
          <MenuSubPopup>
            <MenuParts parts={parts} onChoose={onChoose} />
          </MenuSubPopup>
        </MenuSub>
      ))}
    <MenuSeparator />
    <MenuParts parts={menus.find(({ name }) => name === "Loft")?.parts ?? []} onChoose={onChoose} />
  </>
);
