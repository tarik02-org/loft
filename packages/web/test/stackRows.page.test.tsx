import { draw } from "./draw.ts";
import { NOWHERE } from "./inApp.tsx";
import { views } from "./keptViews.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { within } from "@loft/plugin-coding/client/coding";
import type { Coding } from "@loft/plugin-coding/client/coding";
import { AccountId, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { ItemRef, Pull, Stack } from "@loft/plugin-coding/contract/Forge";
import { StackRows } from "@loft/plugin-coding/web/StackRows";
import { Tabs } from "@loft/plugin/client/Tabs";
import { Services } from "@loft/plugin/host/services";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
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

const TWO_OPEN: Stack = {
  id: 1,
  position: 1,
  size: 2,
  base: "main",
  layers: [
    { number: 12, title: "Tides", state: "open", head: "tides", checked: "passing" },
    { number: 13, title: "Maps", state: "open", head: "maps", checked: "passing" },
  ],
};

const ONE_OPEN: Stack = {
  id: 1,
  position: 2,
  size: 2,
  base: "main",
  layers: [
    { number: 11, title: "Tables", state: "merged", head: "tables", checked: "passing" },
    { number: 12, title: "Tides", state: "open", head: "tides", checked: "passing" },
  ],
};

const topPull = (more: Partial<Pull> = {}): Pull => ({
  ref: { ...of, number: 13 },
  url: "https://forge.example/acme/app/pull/13",
  title: "Maps",
  author: null,
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  head: "maps",
  base: "tides",
  body: "",
  commit: "top-sha-13",
  commits: 2,
  files: 1,
  added: 1,
  removed: 1,
  reviewed: null,
  reviewers: [],
  assignees: [],
  merging: "possible",
  methods: ["squash", "merge"],
  stack: { ...TWO_OPEN, position: 2 },
  checks: [],
  entries: [],
  ...more,
});

const sheet = () => document.querySelector("[role=dialog]");

const until = (what: string, isSo: () => boolean) =>
  Effect.runPromise(Effect.sync(isSo).pipe(waitUntil(what, (is) => is)));

const press = (place: Element | null, says: string) => {
  flushSync(() => {
    [...(place?.querySelectorAll("button") ?? [])].findLast(({ textContent }) => textContent.startsWith(says))?.click();
  });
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
  expect(section?.textContent).not.toContain("Merge stack");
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

it("offers Merge stack (N)… in the header and merges via the topmost open PR with its commit SHA", async () => {
  const fetched: Array<ItemRef> = [];
  const merged: Array<unknown> = [];
  // SAFETY: it asks for these only.
  const coding = {
    hosts: createStore(() => []),
    client: {
      accounts: () => Effect.succeed({ accounts: [], sites: [] }),
      links: () => Effect.succeed([]),
      pull: (ref: ItemRef) =>
        Effect.sync(() => {
          fetched.push(ref);
          return topPull();
        }),
      merge: (asked: unknown) =>
        Effect.sync(() => {
          merged.push(asked);
          return "merged" as const;
        }),
    },
  } as unknown as Coding;
  const tabs = Context.make(Tabs, NOWHERE.tabs);
  const { leave } = draw(
    <QueryClientProvider client={new QueryClient()}>
      <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
        <Services add={tabs}>{within(coding)(<StackRows of={of} stack={TWO_OPEN} mayMerge />)}</Services>
      </ViewsContext>
    </QueryClientProvider>,
  );

  // Does not fetch the topmost PR until the action is clicked.
  expect(fetched).toEqual([]);
  press(document.body, "Merge stack (2)…");

  await until("the stack merge sheet", () => sheet()?.textContent.includes("Squash and merge stack (2)") === true);
  expect(fetched).toEqual([{ ...of, number: 13 }]);
  expect(sheet()?.textContent).toContain("Merge stack (2) into main");
  expect(sheet()?.textContent).toContain("#13 · Maps");
  expect(sheet()?.textContent).toContain("Merges #12 too");

  press(sheet(), "Squash and merge stack (2)");
  await until("the merge", () => merged.length > 0);
  expect(merged).toEqual([{ ref: { ...of, number: 13 }, method: "squash", commit: "top-sha-13" }]);
  leave();
});

it("shows obstacles of the topmost PR when Merge stack is held up", async () => {
  // SAFETY: it asks for these only.
  const coding = {
    hosts: createStore(() => []),
    client: {
      accounts: () => Effect.succeed({ accounts: [], sites: [] }),
      links: () => Effect.succeed([]),
      pull: () => Effect.succeed(topPull({ merging: "conflicts" })),
    },
  } as unknown as Coding;
  const tabs = Context.make(Tabs, NOWHERE.tabs);
  const { leave } = draw(
    <QueryClientProvider client={new QueryClient()}>
      <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
        <Services add={tabs}>{within(coding)(<StackRows of={of} stack={TWO_OPEN} mayMerge />)}</Services>
      </ViewsContext>
    </QueryClientProvider>,
  );

  press(document.body, "Merge stack (2)…");
  await until("the obstacle", () => sheet()?.textContent.includes("Conflicts with tides") === true);
  expect(sheet()?.querySelectorAll("button")).toHaveLength(0);
  leave();
});

it("hides Merge stack when only one open PR remains in the stack", () => {
  // SAFETY: it asks for these only.
  const coding = {
    hosts: createStore(() => []),
    client: {
      accounts: () => Effect.succeed({ accounts: [], sites: [] }),
      links: () => Effect.succeed([]),
    },
  } as unknown as Coding;
  const tabs = Context.make(Tabs, NOWHERE.tabs);
  const { leave } = draw(
    <QueryClientProvider client={new QueryClient()}>
      <Services add={tabs}>{within(coding)(<StackRows of={of} stack={ONE_OPEN} mayMerge />)}</Services>
    </QueryClientProvider>,
  );

  expect(document.body.textContent).not.toContain("Merge stack");
  leave();
});

it("shows In the merge queue in StackRows when the host queues a stack merge", async () => {
  // SAFETY: it asks for these only.
  const coding = {
    hosts: createStore(() => []),
    client: {
      accounts: () => Effect.succeed({ accounts: [], sites: [] }),
      links: () => Effect.succeed([]),
      pull: () => Effect.succeed(topPull()),
      merge: () => Effect.succeed("queued" as const),
    },
  } as unknown as Coding;
  const tabs = Context.make(Tabs, NOWHERE.tabs);
  const { leave } = draw(
    <QueryClientProvider client={new QueryClient()}>
      <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
        <Services add={tabs}>{within(coding)(<StackRows of={of} stack={TWO_OPEN} mayMerge />)}</Services>
      </ViewsContext>
    </QueryClientProvider>,
  );

  press(document.body, "Merge stack (2)…");
  await until("the stack merge sheet", () => sheet()?.textContent.includes("Squash and merge stack (2)") === true);
  press(sheet(), "Squash and merge stack (2)");
  await until("the queued label", () => document.body.textContent.includes("In the merge queue"));
  expect(document.body.textContent).toContain("In the merge queue");
  leave();
});

it("shows the error instead of stale cached details when refreshing the topmost PR fails", async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["coding", "pull", { ...of, number: 13 }], topPull());
  // SAFETY: it asks for these only.
  const coding = {
    hosts: createStore(() => []),
    client: {
      accounts: () => Effect.succeed({ accounts: [], sites: [] }),
      links: () => Effect.succeed([]),
      pull: () => Effect.fail(new ForgeProblem({ reason: { _tag: "Refused" }, detail: "Host unreachable" })),
    },
  } as unknown as Coding;
  const tabs = Context.make(Tabs, NOWHERE.tabs);
  const { leave } = draw(
    <QueryClientProvider client={queryClient}>
      <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
        <Services add={tabs}>{within(coding)(<StackRows of={of} stack={TWO_OPEN} mayMerge />)}</Services>
      </ViewsContext>
    </QueryClientProvider>,
  );

  press(document.body, "Merge stack (2)…");
  await until("the error", () => sheet()?.textContent.includes("Host unreachable") === true);
  expect(sheet()?.textContent).not.toContain("Squash and merge stack (2)");
  expect(sheet()?.textContent).toContain("Try again");
  leave();
});
