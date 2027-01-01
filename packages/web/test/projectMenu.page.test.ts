import { allHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { Entries } from "@loft/plugin/web/Entries";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Effect from "effect/Effect";
import { WavesIcon } from "lucide-react";
import { expect, it, vi } from "vite-plus/test";

const settled: Array<string> = [];

vi.mock("virtual:plugin-sources", () => {
  const plugin = WebPlugin.make({
    id: coding.id,
    name: coding.name,
    description: coding.description,
    layer: Entries.add({
      at: "thread",
      label: "Settle",
      icon: WavesIcon,
      run: ({ id }) => Effect.sync(() => settled.push(id)),
    }),
  });
  return { sources: { coding: () => Promise.resolve({ default: plugin }) } };
});

it("keeps a plugin's Settle beside the project's in the menu of a thread on its own", async () => {
  const app = await openApp(["charts", "tides"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
  });
  await app.open("charts");
  await app.until("tides in the sidebar", () => app.besides("Settle tides") !== undefined);
  app.besides("Settle tides")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await app.until("the menu", () => allHere("[role=menuitem]").length > 0);

  const entries = allHere("[role=menuitem]").filter(({ textContent }) => textContent === "Settle");
  expect(entries).toHaveLength(2);
  entries[0]?.click();
  await app.until("the plugin action", () => settled.includes("tides"));
  expect(app.server.asked("projects.update")).toEqual([]);
});
