import type { AppMenu, AppMenuPart } from "@loft/domain/Shell";
import { makeCommand } from "@loft/plugin/client/Command";
import type { Standing } from "@loft/plugin/client/Command";
import { expect, it } from "vite-plus/test";

import { APP_COMMANDS } from "#/commands/catalog.ts";
import { appMenusOf } from "#/commands/appMenu.ts";
import type { MenuNow, MenuPlace } from "#/commands/appMenu.ts";

const now = (standings: Readonly<Record<string, Standing>> = {}, more: Partial<MenuNow> = {}): MenuNow => ({
  commands: APP_COMMANDS,
  standingOf: (id) => standings[id],
  keyOf: ({ keys }) => keys[0],
  zones: [],
  ...more,
});

const labelsOf = (menus: ReadonlyArray<AppMenu>, name: AppMenu["name"]) =>
  menus
    .find((menu) => menu.name === name)
    ?.parts.flatMap((part) => (part._tag === "Command" || part._tag === "Submenu" ? [part.label] : []));
const commandIn = (menus: ReadonlyArray<AppMenu>, id: string) =>
  menus.flatMap(({ parts }) => parts).find((part) => part._tag === "Command" && part.id === id);

const isLine = (part: AppMenuPart | undefined) => part?._tag === "Separator";
const command = (name: string, group: string) =>
  makeCommand({ plugin: "tides", name, title: `${group} by tides`, group, keys: [] });

it("parts nothing from nothing, wherever it is drawn", () => {
  for (const place of ["mac", "system", "shell", "browser"] satisfies ReadonlyArray<MenuPlace>) {
    for (const menus of [appMenusOf(place), appMenusOf(place, now())]) {
      for (const { parts } of menus) {
        expect(isLine(parts[0]) || isLine(parts.at(-1))).toBe(false);
        expect(parts.some((part, index) => isLine(part) && isLine(parts[index + 1]))).toBe(false);
      }
    }
  }
});

it("has nothing of the shell in a browser", () => {
  const menus = appMenusOf("browser", now());
  expect(menus.flatMap(({ parts }) => parts).filter(({ _tag }) => _tag === "Own")).toEqual([]);
  expect(menus).toHaveLength(8);
});

it("offers what the shell does by itself while there is no page", () => {
  expect(appMenusOf("mac").map(({ name }) => name)).toEqual(["Loft", "File", "Edit", "View", "Window", "Help"]);
});

it("says what each would do now, with the key of the person", () => {
  const menus = appMenusOf(
    "browser",
    now({ "thread.pin": { label: "Unpin" }, "sidebar.toggle": { isChecked: true } }, { keyOf: () => "Mod+Alt+Q" }),
  );
  expect(commandIn(menus, "thread.pin")).toMatchObject({ label: "Unpin", isEnabled: true, key: "Mod+Alt+Q" });
  expect(commandIn(menus, "sidebar.toggle")).toMatchObject({ label: "Sidebar", isChecked: true });
  expect(commandIn(menus, "agent.stop")).toMatchObject({ isEnabled: false, isChecked: null });
});

it("has one entry for a thread that is all of its project", () => {
  const settle = { label: "Settle the thread" };
  const menus = appMenusOf("browser", now({ "thread.settle": settle, "thread.close": settle }));
  expect(labelsOf(menus, "Thread")?.filter((label) => label === settle.label)).toHaveLength(1);
  // The one with the key.
  expect(commandIn(menus, "thread.settle")).toMatchObject(settle);
});

it("takes the commands of plugins along, by their headings", () => {
  const added = [command("a", "Tabs"), command("b", "This thread"), command("c", "Harbor")];
  const menus = appMenusOf("browser", now({}, { commands: [...APP_COMMANDS, ...added] }));

  expect(labelsOf(menus, "View")).toContain("Tabs by tides");
  expect(labelsOf(menus, "Thread")).toEqual(expect.arrayContaining(["This thread by tides", "Harbor"]));
});
