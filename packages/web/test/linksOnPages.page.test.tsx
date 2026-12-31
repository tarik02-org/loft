import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { PluginId } from "@loft/domain/Plugin";
import { tabOf } from "@loft/plugin/client/Tab";
import { Mentions } from "@loft/plugin/web/Mentions";
import type { MentionLook } from "@loft/plugin/web/Mentions";
import { makeTab, TabKinds } from "@loft/plugin/web/Tab";
import type { TabLabel } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { TextLink } from "@loft/ui/TextLink";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

// Where a tab is a page of its own, as on a phone, only what can be such a page opens here.

const TIDES = PluginId.make("tides");
const CHART = tabOf({ plugin: TIDES, name: "chart", params: Schema.Struct({}) });
const WAVE = tabOf({ plugin: TIDES, name: "wave", params: Schema.Struct({}) });
const Links = () => (
  <>
    {["chart", "wave"].map((kind) => (
      <TextLink key={kind} address={`https://${kind}.example/1`} text={kind}>
        {kind}
      </TextLink>
    ))}
  </>
);
const Label = ({ children }: { readonly children: (label: TabLabel) => ReactNode }) =>
  children({ title: "Tides", icon: null });
const chart = makeTab(CHART, { render: () => null, page: () => <Links />, Label });
const wave = makeTab(WAVE, { render: () => null, Label });
const lookOf = (kind: string, tab: typeof CHART): MentionLook => ({
  kind,
  Label,
  tab: () => tab.at({}),
  Page: ({ address, children }) =>
    children(address.startsWith(`https://${kind}.`) ? { id: "1", name: kind } : undefined),
});
vi.mock("virtual:plugin-sources", () => {
  const plugin = WebPlugin.make({
    id: TIDES,
    name: "Tides",
    description: "When it is high water.",
    layer: Layer.merge(TabKinds.add(chart, wave), Mentions.add(lookOf("chart", CHART), lookOf("wave", WAVE))),
  });
  return { sources: { tides: () => Promise.resolve({ default: plugin }) } };
});

const link = (words: string) =>
  [...document.querySelectorAll("a[href*='.example/']")].find(({ textContent }) => textContent === words);

it("leaves a link to the browser whose tab cannot be a page", async () => {
  const app = await openApp(["ebb"], (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: TIDES, name: "Tides" }]]);
  });
  await app.open("ebb");
  window.history.pushState(null, "", "/tabs/tides/chart");
  await app.until("the links", () => link("chart")?.hasAttribute("data-opens-here") === true);
  expect(link("wave")?.hasAttribute("data-opens-here")).toBe(false);
});
