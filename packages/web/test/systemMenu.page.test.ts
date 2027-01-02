import { openApp } from "./app.ts";
import { bridge } from "./shell.ts";

import type { ShellAppMenu, ShellBridge, ShellMenuNews } from "@loft/domain/Shell";
import { flushSync } from "react-dom";
import { beforeAll, expect, it, vi } from "vite-plus/test";

// What the page has the system show on a Mac, and what it does as something is chosen there.

const told: Array<ShellAppMenu | null> = [];
const drawing: Array<boolean> = [];
const heeding = new Set<(news: ShellMenuNews) => void>();
const shell: ShellBridge = {
  ...bridge,
  tell: (message) => {
    if (message._tag === "AppMenu") {
      told.push(message.menu);
    }
  },
  heedAppMenu: (heed, draws) => {
    drawing.push(draws);
    heeding.add(heed);
    return () => heeding.delete(heed);
  },
};
Object.assign(window, { loftShell: shell });
Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });

const entry = (id: string) =>
  told
    .at(-1)
    ?.menus.flatMap(({ parts }) => parts)
    .flatMap((part) => (part._tag === "Command" ? [part] : []))
    .find((part) => part.id === id);
const choose = (id: string) => {
  flushSync(() => {
    for (const heed of heeding) {
      heed({ _tag: "Chosen", id });
    }
  });
};
const sidebarButton = (name: string) => document.querySelector(`[aria-label='${name} the sidebar']`);

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"]);
  await app.open("tides");
});

it("tells how all stands, and runs what was chosen but for a key that the page has had", async () => {
  await app.until("the thread in the menu", () => entry("thread.pin")?.isEnabled === true);
  expect(entry("thread.pin")).toMatchObject({ label: "Pin" });
  expect(entry("sidebar.toggle")).toMatchObject({ isChecked: true });

  // The page is asked to open one only where it has one.
  expect(drawing).not.toContain(true);

  // Nothing is there to go on to, so the page leaves the key alone, and the system's menu gets it.
  app.key("g", { metaKey: true });
  choose("sidebar.toggle");
  expect(sidebarButton("Hide")).not.toBeNull();

  const later = performance.now() + 60_000;
  const clock = vi.spyOn(performance, "now").mockReturnValue(later);
  choose("sidebar.toggle");
  clock.mockRestore();
  expect(sidebarButton("Show")).not.toBeNull();
  await app.until("the check to go", () => entry("sidebar.toggle")?.isChecked === false);
});
