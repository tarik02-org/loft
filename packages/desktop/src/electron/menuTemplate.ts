import { OWN_ENTRIES } from "@loft/client/commands/appMenu";
import type { AppMenu, AppMenuEntry, AppMenuPart, ShellDoing, ShellOwn } from "@loft/domain/Shell";
import type { MenuItemConstructorOptions } from "electron";

import { acceleratorOf } from "./accelerator.ts";
import type { Platform } from "./accelerator.ts";
import { MenuChosen } from "./ElectronMenu.ts";
import type { SystemMenus } from "./ElectronMenu.ts";

export interface TemplateOptions {
  readonly platform: Platform;
  readonly choose: (chosen: MenuChosen) => void;
  /** Does one of these to a window, where Electron has nothing for it that fits. */
  readonly act: (doing: ShellDoing, window: Electron.BaseWindow | undefined) => void;
}

type Role = NonNullable<MenuItemConstructorOptions["role"]>;
/** Those that the system or Electron does, with the keys that the system has for it. */
const ROLES = {
  about: "about",
  quit: "quit",
  undo: "undo",
  redo: "redo",
  cut: "cut",
  copy: "copy",
  paste: "paste",
  pastePlain: "pasteAndMatchStyle",
  selectAll: "selectAll",
  services: "services",
  hide: "hide",
  hideOthers: "hideOthers",
  showAll: "unhide",
  spelling: "toggleSpellChecker",
  fullScreen: "togglefullscreen",
  minimize: "minimize",
  zoomWindow: "zoom",
  front: "front",
} as const satisfies Partial<Record<ShellOwn, Role>>;
const hasRole = (own: ShellOwn): own is keyof typeof ROLES => Object.hasOwn(ROLES, own);

const MENU_ROLES: Readonly<Partial<Record<AppMenu["name"], Role>>> = { Window: "window", Help: "help" };

const SUBSTITUTIONS: Array<MenuItemConstructorOptions> = [
  { role: "showSubstitutions" },
  { type: "separator" },
  { role: "toggleSmartQuotes" },
  { role: "toggleSmartDashes" },
  { role: "toggleTextReplacement" },
];
const SPEECH: Array<MenuItemConstructorOptions> = [{ role: "startSpeaking" }, { role: "stopSpeaking" }];

/** Written as the sign above the `=` that it is on. */
const PLUS = "CommandOrControl+Plus";

/** Electron underlines the letter after an `&`, unless there are two. */
const literally = (label: string): string => label.replaceAll("&", "&&");

/** A command is found again by this ID. None of Electron's begins so. */
export const itemId = (id: string): string => `loft:${id}`;

export function templateOf(
  { menus, servers }: Pick<SystemMenus, "menus" | "servers">,
  options: TemplateOptions,
): Array<MenuItemConstructorOptions> {
  return menus.map(({ name, parts }) => {
    const role = MENU_ROLES[name];
    return {
      label: name === "Loft" ? name : `&${name}`,
      ...(role === undefined ? {} : { role }),
      submenu: parts.map((part) => itemOf(part, servers, options)),
    };
  });
}

export const entriesOf = (
  entries: ReadonlyArray<AppMenuEntry>,
  options: TemplateOptions,
): Array<MenuItemConstructorOptions> => entries.map((entry) => itemOf(entry, [], options));

/** Electron has turned a check as it is pressed. What comes of that, the page or the servers say. */
const turnBack = (item: Pick<Electron.MenuItem, "checked">) => {
  item.checked = !item.checked;
};

function itemOf(
  part: AppMenuPart,
  servers: SystemMenus["servers"],
  options: TemplateOptions,
): MenuItemConstructorOptions {
  const { platform, choose } = options;
  switch (part._tag) {
    case "Separator":
      return { type: "separator" };
    case "Submenu":
      return { label: literally(part.label), submenu: part.entries.map((entry) => itemOf(entry, servers, options)) };
    case "Own":
      return ownItem(part.own, servers, options);
    case "Command": {
      const { id, label, key, isEnabled, isChecked } = part;
      const accelerator = key === null ? undefined : acceleratorOf(key, platform);
      return {
        id: itemId(id),
        label: literally(label),
        enabled: isEnabled,
        ...(isChecked === null ? {} : { type: "checkbox", checked: isChecked }),
        // Elsewhere than on a Mac it is only shown: the page hears its keys itself.
        ...(accelerator === undefined ? {} : { accelerator, registerAccelerator: false }),
        click: (pressed) => {
          turnBack(pressed);
          choose(MenuChosen.Command({ id }));
        },
      };
    }
  }
}

function ownItem(
  own: ShellOwn,
  servers: SystemMenus["servers"],
  { platform, choose, act }: TemplateOptions,
): MenuItemConstructorOptions {
  const { label, key, keyOnMac = key } = OWN_ENTRIES[own];
  if (hasRole(own)) {
    return { role: ROLES[own], label };
  }
  const shownKey = platform === "mac" ? keyOnMac : key;
  const accelerator = own === "zoomIn" ? PLUS : shownKey === undefined ? undefined : acceleratorOf(shownKey, platform);
  const item = { label, ...(accelerator === undefined ? {} : { accelerator }) };
  switch (own) {
    case "servers":
      return {
        label,
        submenu: [
          ...servers.map(({ origin, name, isCurrent }): MenuItemConstructorOptions => ({
            label: literally(name),
            type: "checkbox",
            checked: isCurrent,
            click: (pressed) => {
              turnBack(pressed);
              choose(MenuChosen.Server({ origin }));
            },
          })),
          { type: "separator", visible: servers.length > 0 },
          {
            label: "Open another server…",
            click: () => {
              choose(MenuChosen.OtherServer());
            },
          },
        ],
      };
    case "substitutions":
      return { label, submenu: SUBSTITUTIONS };
    case "speech":
      return { label, submenu: SPEECH };
    case "newWindow":
      return {
        ...item,
        click: () => {
          choose(MenuChosen.NewWindow());
        },
      };
    case "licenses":
      return {
        ...item,
        click: () => {
          choose(MenuChosen.Licenses());
        },
      };
    case "actualSize":
    case "zoomIn":
    case "zoomOut":
    case "reload":
    case "forceReload":
    case "devTools":
    case "closeWindow":
      return {
        ...item,
        click: (_item, window) => {
          act(own, window);
        },
      };
  }
}
