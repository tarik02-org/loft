import { allHere, oneHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { PluginId } from "@loft/domain/Plugin";
import { tabOf } from "@loft/plugin/client/Tab";
import { TabKinds, makeTab } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Schema from "effect/Schema";
import { WavesIcon } from "lucide-react";
import { expect, it, vi } from "vite-plus/test";

const TIDES = PluginId.make("tides");
const chart = makeTab(tabOf({ plugin: TIDES, name: "chart", params: Schema.Struct({}) }), {
  render: () => <p>High water at six.</p>,
  Label: ({ children }) => children({ title: "Chart", icon: null }),
  entry: { title: "Chart", icon: WavesIcon, params: {} },
  keeps: { by: () => "all", Kept: ({ isLookedAt }) => <i>{isLookedAt ? "looked at" : "left"}</i> },
});
vi.mock("virtual:plugin-sources", () => {
  const plugin = WebPlugin.make({
    id: TIDES,
    name: "Tides",
    description: "When it is high water.",
    layer: TabKinds.add(chart),
  });
  return { sources: { tides: () => Promise.resolve({ default: plugin }) } };
});

/** What goes on of the tab, whatever page is open; nothing if nothing does. */
const goesOn = () => document.querySelector("[hidden][inert] i")?.textContent;
const inStrip = (label: string) => oneHere(`main [aria-label="${label}"]`);

it("goes on with what a tab keeps in another project and on another page, and ends it with the tab", async () => {
  const app = await openApp(["ebb", "flow"], (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: TIDES, name: "Tides" }]]);
  });
  await app.open("ebb");
  expect(goesOn()).toBeUndefined();
  await app.until("the strip of tabs", () => inStrip("New tab") !== null);
  inStrip("New tab")?.click();
  await app.press("Chart");
  await app.until("the chart", () => goesOn() === "looked at");
  await app.open("flow");
  await app.until("nobody at the chart", () => goesOn() === "left");
  await app.pressNew();
  expect(goesOn()).toBe("left");
  await app.open("ebb");
  const tab = allHere("main [role=tab]").find((one) => one.textContent.includes("Chart"));
  tab?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  await app.until("somebody at the chart again", () => goesOn() === "looked at");
  inStrip("Close Chart")?.click();
  await app.until("the end of it", () => goesOn() === undefined);
});
