import { allHere, openApp } from "./app.ts";

import { PluginId } from "@loft/domain/Plugin";
import { ALL_ZONES } from "@loft/domain/Zones";
import { contributedTo } from "@loft/plugin/host/contributed";
import { Connections } from "@loft/plugin/web/Connections";
import { useId } from "react";
import { expect, it, vi } from "vite-plus/test";

import type * as Plugins from "../src/plugins/plugins.ts";

const nothing = () => null;
const contributed = [
  contributedTo(Connections, PluginId.make("harbour"), {
    title: "Harbour",
    icon: nothing,
    for: "other",
    body: nothing,
    Add: nothing,
    Known({ children }) {
      const port = { key: "port", title: `Port ${useId()}`, icon: nothing };
      return children({ connected: [{ ...port, inZones: ALL_ZONES }], offered: [port] });
    },
  }),
];

vi.mock("../src/plugins/plugins.ts", async (original) => ({
  ...(await original<typeof Plugins>()),
  usePlugins: () => ({ infos: [], contributed }),
}));

const offers = () => allHere("[data-slot=menu-popup][data-open] [role=menuitem]").map((one) => one.textContent);

it("offers in Add the same port that the service found for Overview", async () => {
  const app = await openApp(["Tidewatch"]);
  window.history.pushState(null, "", "/connections");
  await app.sees("Port ");
  await app.press("Add");
  await app.until("the menu", () => offers().includes("MCP server"));
  expect(document.querySelector("[data-anchor=connections]")?.textContent).toContain(
    offers().find((title) => title.startsWith("Port ")),
  );
});

it("names each kind with how many there are, and has what the page stays at", () => {
  const list = document.querySelector("[data-app-page]");
  expect([...(list?.querySelectorAll("section h2:not(.sr-only)") ?? [])].map((one) => one.textContent)).toEqual([
    "Other1",
  ]);
  expect(list?.querySelector("[data-list-row]")?.getAttribute("data-anchor")).toBe("harbour:port");
});
