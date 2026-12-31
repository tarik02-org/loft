import { draw } from "./draw.ts";
import { NOWHERE } from "./inApp.tsx";

import { within } from "@loft/plugin-coding/client/coding";
import type { Coding } from "@loft/plugin-coding/client/coding";
import { AccountId } from "@loft/plugin-coding/contract/Forge";
import type { Stack } from "@loft/plugin-coding/contract/Forge";
import { StackRows } from "@loft/plugin-coding/web/StackRows";
import { Tabs } from "@loft/plugin/client/Tabs";
import { Services } from "@loft/plugin/host/services";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";
import { createStore } from "zustand";

const of = { accountId: AccountId.make("ann"), repository: "acme/app", kind: "pull", number: 12 } as const;
const STACK: Stack = {
  id: 1,
  position: 2,
  size: 3,
  base: "main",
  layers: [
    { number: 11, title: "Tables", state: "merged", head: "tables", checked: "passing" },
    { number: 12, title: "Tides", state: "open", head: "tides", checked: "failing" },
    { number: 13, title: "Maps", state: "draft", head: "maps", checked: null },
  ],
};

it("shows a stack from the lowest up, which one this is, and leads to the others", () => {
  const opened: Array<TabAddress> = [];
  // SAFETY: it asks for these only.
  const coding = {
    hosts: createStore(() => []),
    client: {
      accounts: () => Effect.succeed({ accounts: [], sites: [] }),
      links: () => Effect.succeed([]),
    },
  } as unknown as Coding;
  const tabs = Context.make(Tabs, {
    ...NOWHERE.tabs,
    open: (address) =>
      Effect.sync(() => {
        opened.push(address);
      }),
  });
  const { leave } = draw(
    <QueryClientProvider client={new QueryClient()}>
      <Services add={tabs}>{within(coding)(<StackRows of={of} stack={STACK} />)}</Services>
    </QueryClientProvider>,
  );
  const section = document.querySelector("section[aria-label=Stack]");
  const rows = [...(section?.querySelectorAll("button") ?? [])];
  expect(section?.textContent).toContain("2 of 3");
  expect(rows.map(({ textContent }) => textContent)).toEqual([
    expect.stringContaining("Tables"),
    expect.stringContaining("Tides"),
    expect.stringContaining("Maps"),
  ]);
  expect(rows.map((row) => row.getAttribute("aria-current"))).toEqual(["false", "true", "false"]);
  // How checks are is of no more use once one is merged.
  expect(rows.map((row) => row.querySelector("[aria-label*=checks]") !== null)).toEqual([false, true, false]);
  rows[2]?.click();
  expect(JSON.stringify(opened)).toContain("13");
  leave();
});
