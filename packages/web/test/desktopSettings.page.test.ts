import { openApp } from "./app.ts";
import { bridge } from "./shell.ts";

import type { ShellBridge, ShellDesktop, ShellMessage } from "@loft/domain/Shell";
import { expect, it } from "vite-plus/test";

const messages: ShellMessage[] = [];
const desktop: ShellDesktop = {
  servers: [
    { origin: "https://loft.example.com", name: "loft.example.com", isLocal: false, isCurrent: true, isPinned: true },
    { origin: "http://localhost:4400", name: "This computer", isLocal: true, isCurrent: false, isPinned: false },
  ],
  local: { isAvailable: true, state: "running", version: "1.0.0", data: null, address: null, problem: null },
  askOnLaunch: true,
};
let update: ((next: ShellDesktop) => void) | undefined;
const shell: ShellBridge = {
  ...bridge,
  tell: (message) => {
    messages.push(message);
  },
  heedDesktop: (heed) => {
    update = heed;
    heed(desktop);
    return () => {
      update = undefined;
    };
  },
};
Object.assign(window, { loftShell: shell });

const trigger = () => document.querySelector<HTMLElement>('[aria-label="Loft — loft.example.com"]');

it("keeps restart and removal in Desktop settings and lets a stale starting snapshot recover", async () => {
  const app = await openApp(["tides"]);
  await app.open("tides");
  await app.until("server menu", () => trigger() !== null);
  trigger()?.click();
  await app.button("Stop local server");
  const menu = document.querySelector('[role="menu"]');
  expect(menu?.textContent).toContain("Running");
  expect(menu?.textContent).not.toMatch(/Restart|Remove/);

  await app.press("Desktop settings…");
  await app.button("Restart");
  update?.({ ...desktop, local: { ...desktop.local, state: "starting" } });
  await app.press("Start");
  expect(messages).toContainEqual({ _tag: "LocalAction", action: "start" });
  await app.press("More local server actions");
  await app.press("Remove…");
  expect(messages).toContainEqual({ _tag: "LocalAction", action: "remove" });
});
