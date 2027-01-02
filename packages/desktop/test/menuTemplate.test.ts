import { appMenusOf } from "@loft/client/commands/appMenu";
import type { MenuItemConstructorOptions } from "electron";
import { expect, it } from "vite-plus/test";

import { acceleratorOf } from "../src/electron/accelerator.ts";
import { templateOf } from "../src/electron/menuTemplate.ts";

it("writes keys as Electron does, and leaves those to a text that it needs itself", () => {
  const written = [
    ["Mod+Shift+P", "Shift+Command+P", "Control+Shift+P"],
    ["Mod+Alt+ArrowUp", "Alt+Command+Up", "Control+Alt+Up"],
    ["Mod+Shift+[BracketLeft]", "Shift+Command+[", "Control+Shift+["],
    ["Mod+,", "Command+,", "Control+,"],
    ["Mod+\\", "Command+\\", "Control+\\"],
    ["F6", "F6", "F6"],
    ["Escape", undefined, undefined],
    ["?", undefined, undefined],
    ["Alt+ArrowUp", undefined, undefined],
    ["nonsense", undefined, undefined],
  ] as const;

  for (const [key, onMac, onLinux] of written) {
    expect([key, acceleratorOf(key, "mac"), acceleratorOf(key, "linux")]).toEqual([key, onMac, onLinux]);
  }
});

const itemsOf = (template: ReadonlyArray<MenuItemConstructorOptions>): ReadonlyArray<MenuItemConstructorOptions> =>
  template.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? itemsOf(item.submenu) : [])]);

it("has Electron register no key that the page hears itself", () => {
  const command = { id: "thread.pin", label: "Pin R&D", key: "Mod+Alt+Q", isEnabled: true, isChecked: null } as const;
  const template = templateOf(
    { menus: [{ name: "Thread", parts: [{ _tag: "Command", ...command }] }], servers: [] },
    { platform: "linux", act: () => undefined, choose: () => undefined },
  );
  expect(itemsOf(template).find(({ label }) => label === "Pin R&&D")).toMatchObject({
    accelerator: "Control+Alt+Q",
    registerAccelerator: false,
    enabled: true,
  });
});

it("leaves the check to what the page and the servers say, which Electron turns with each press", () => {
  const command = { id: "sidebar.toggle", label: "Sidebar", key: null, isEnabled: true, isChecked: true } as const;
  const parts = [
    { _tag: "Command", ...command },
    { _tag: "Own", own: "servers" },
  ] as const;
  const servers = [
    { origin: "https://tides.example", name: "tides", isLocal: false, isCurrent: true, isPinned: false },
  ];
  const template = templateOf(
    { menus: [{ name: "View", parts }], servers },
    { platform: "mac", act: () => undefined, choose: () => undefined },
  );
  const checks = itemsOf(template).filter(({ type }) => type === "checkbox");
  expect(checks).toHaveLength(2);

  for (const { click } of checks) {
    const turned = { checked: false };
    // SAFETY: what is pressed looks at nothing else of an item.
    (click as unknown as (item: typeof turned) => void)(turned);
    expect(turned.checked).toBe(true);
  }
});

it("follows what Apple wants of the first menu", () => {
  const options = { platform: "mac", act: () => undefined, choose: () => undefined } as const;
  const [first] = templateOf({ menus: appMenusOf("mac"), servers: [] }, options);
  const roles = itemsOf(first === undefined ? [] : [first]).flatMap(({ role }) => role ?? []);
  expect(roles).toEqual(["about", "services", "hide", "hideOthers", "unhide", "quit"]);
});
