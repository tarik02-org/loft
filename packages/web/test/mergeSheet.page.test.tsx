import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { within } from "@loft/plugin-coding/client/coding";
import type { Coding } from "@loft/plugin-coding/client/coding";
import { AccountId } from "@loft/plugin-coding/contract/Forge";
import type { MergeOutcome, Pull } from "@loft/plugin-coding/contract/Forge";
import { MergeButton } from "@loft/plugin-coding/web/MergeButton";
import { MergeSheet } from "@loft/plugin-coding/web/MergeSheet";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import type { ComponentType } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";
import { createStore } from "zustand";

import { views } from "./keptViews.ts";

const ref = { accountId: AccountId.make("ann"), repository: "acme/app", kind: "pull", number: 12 } as const;
const PULL: Pull = {
  ref,
  url: "https://forge.example/acme/app/pull/12",
  title: "Fix login",
  author: null,
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  head: "fix-login",
  base: "main",
  body: "",
  commit: "abc",
  commits: 3,
  files: 1,
  added: 1,
  removed: 1,
  reviewed: null,
  reviewers: [],
  assignees: [],
  merging: "possible",
  methods: ["squash", "merge"],
  checks: [],
  entries: [],
};

const sheet = () => document.querySelector("[role=dialog]");
const until = (what: string, isSo: () => boolean) =>
  Effect.runPromise(Effect.sync(isSo).pipe(waitUntil(what, (is) => is)));
const press = (place: Element | null, says: string) => {
  flushSync(() => {
    [...(place?.querySelectorAll("button") ?? [])].findLast(({ textContent }) => textContent.startsWith(says))?.click();
  });
};

const Wide = ({ pull }: { readonly pull: Pull }) => <MergeButton pull={pull} onHeldUp={() => undefined} />;

/** Draws one of these with a button, and answers with what the host was asked. */
function placed(
  more: Partial<Pull>,
  outcome: MergeOutcome,
  Button: ComponentType<{ readonly pull: Pull }>,
  kept = views(),
) {
  const merged: Array<unknown> = [];
  // SAFETY: they ask for this only.
  const coding = {
    hosts: createStore(() => []),
    client: {
      accounts: () => Effect.succeed({ accounts: [], sites: [] }),
      links: () => Effect.succeed([]),
      merge: (asked: unknown) =>
        Effect.sync(() => {
          merged.push(asked);
          return outcome;
        }),
    },
  } as unknown as Coding;
  const { leave } = draw(
    <QueryClientProvider client={new QueryClient()}>
      <ViewsContext value={{ place: kept, person: kept, tab: "one", path: [] }}>
        {within(coding)(<Button pull={{ ...PULL, ...more }} />)}
      </ViewsContext>
    </QueryClientProvider>,
  );
  return { merged, leave };
}
function drawn(more: Partial<Pull>, outcome: MergeOutcome = "merged", trigger = "Merge…", kept = views()) {
  const here = placed(more, outcome, MergeSheet, kept);
  press(document.body, trigger);
  return here;
}

it("merges in the way that is chosen, once that is confirmed", async () => {
  const { merged, leave } = drawn({});
  await until("the ways", () => sheet()?.textContent.includes("All 3 commits, plus a merge commit") === true);
  press(sheet(), "Merge");
  expect(merged).toEqual([]);
  press(sheet(), "Merge");
  await until("the merge", () => merged.length > 0);
  // Of the commit that was seen.
  expect(merged).toEqual([{ ref, method: "merge", commit: "abc" }]);
  leave();
});

it("takes the only way that is allowed, also where another was chosen before", async () => {
  const kept = views();
  const before = drawn({}, "merged", "Merge…", kept);
  await until("the ways", () => sheet() !== null);
  press(sheet(), "Merge");
  before.leave();

  const phone = drawn({ methods: ["squash"] }, "merged", "Merge…", kept);
  await until("the sheet", () => sheet() !== null);
  expect(sheet()?.querySelectorAll("[role=radio]")).toHaveLength(0);
  press(sheet(), "Squash and merge");
  await until("the merge", () => phone.merged.length > 0);
  expect(phone.merged).toEqual([{ ref, method: "squash", commit: "abc" }]);
  phone.leave();

  const wide = placed({ methods: ["squash"] }, "merged", Wide, kept);
  expect([...document.querySelectorAll("button")].map((one) => one.textContent)).toEqual(["Squash and merge"]);
  wide.leave();
});

it("says that its host does not tell which ways are allowed", async () => {
  const { leave } = drawn({ areMethodsGuessed: true });
  await until("the ways", () => sheet() !== null);
  expect(sheet()?.textContent).toContain("doesn't tell Loft all the rules for a merge, so it may refuse");
  leave();
});

it("says what is in the way instead, where the host would refuse", async () => {
  const { leave } = drawn({ merging: "conflicts" });
  await until("the reason", () => sheet()?.textContent.includes("Conflicts with main") === true);
  expect(sheet()?.querySelectorAll("button")).toHaveLength(0);
  leave();
});

it("says what else is merged before that is confirmed, on a phone and beside the title", async () => {
  const stacked = {
    base: "part-11",
    stack: {
      id: 1,
      position: 4,
      size: 5,
      base: "main",
      layers: (
        [
          [9, "merged"],
          [10, "open"],
          [11, "draft"],
          [12, "open"],
          [13, "open"],
        ] as const
      ).map(([number, state]) => ({
        number,
        state,
        title: `Part ${number}`,
        head: `part-${number}`,
        checked: "passing",
      })),
    },
    methods: ["squash"],
  } satisfies Partial<Pull>;
  const phone = drawn(stacked, "merged", "Merge stack (3)…");
  await until("the others", () => sheet()?.textContent.includes("Merges #10 and #11 too") === true);
  expect(sheet()?.textContent).toContain("Merge stack (3) into main");
  expect(sheet()?.textContent).toContain("Squash and merge stack (3)");
  phone.leave();
  const wide = placed(stacked, "merged", Wide);
  expect(document.body.textContent).not.toContain("Merges #10");
  press(document.body, "Squash and merge");
  await until("the others", () => document.body.textContent.includes("Merges #10 and #11 too"));
  expect(wide.merged).toEqual([]);
  press(document.body, "Confirm?");
  await until("the merge", () => wide.merged.length > 0);
  wide.leave();
});

it("keeps plain Merge… for the bottom-most open PR and when only one open PR remains in a stack", () => {
  const bottom = placed(
    {
      stack: {
        id: 1,
        position: 1,
        size: 2,
        base: "main",
        layers: [
          { number: 12, state: "open", title: "Part 1", head: "part-12", checked: "passing" },
          { number: 13, state: "open", title: "Part 2", head: "part-13", checked: "passing" },
        ],
      },
    },
    "merged",
    MergeSheet,
  );
  expect(document.body.textContent).toContain("Merge…");
  expect(document.body.textContent).not.toContain("Merge stack");
  bottom.leave();

  const loneOpen = placed(
    {
      stack: {
        id: 1,
        position: 2,
        size: 2,
        base: "main",
        layers: [
          { number: 11, state: "merged", title: "Part 1", head: "part-11", checked: "passing" },
          { number: 12, state: "open", title: "Part 2", head: "part-12", checked: "passing" },
        ],
      },
    },
    "merged",
    MergeSheet,
  );
  expect(document.body.textContent).toContain("Merge…");
  expect(document.body.textContent).not.toContain("Merge stack");
  loneOpen.leave();
});

it("does not call merged what is only in a queue", async () => {
  const { merged, leave } = drawn({}, "queued");
  await until("the ways", () => sheet() !== null);
  press(sheet(), "Squash and merge");
  await until("the queue", () => document.body.textContent.includes("In the merge queue"));
  expect(merged).toHaveLength(1);
  leave();
});
