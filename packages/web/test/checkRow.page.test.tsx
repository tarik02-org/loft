import { sizePage, WIDE } from "./page.ts";
import { afterwards, draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { within } from "@loft/plugin-coding/client/coding";
import type { Coding } from "@loft/plugin-coding/client/coding";
import { AccountId } from "@loft/plugin-coding/contract/Forge";
import { CheckRow } from "@loft/plugin-coding/web/CheckRow";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { Tips } from "@loft/ui/Tip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { views } from "./keptViews.ts";

const ref = { accountId: AccountId.make("ann"), repository: "acme/app", kind: "pull", number: 12 } as const;

/** What a row says of a check that took so many milliseconds. */
function saysOf(took: number) {
  // SAFETY: the row asks for nothing of it before somebody presses something.
  const coding = {} as Coding;
  const { place, leave } = draw(
    <QueryClientProvider client={new QueryClient()}>
      <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
        {within(coding)(
          <CheckRow
            of={ref}
            name="#12"
            check={{ id: "1", name: "unit", state: "success", description: null, url: null, took, hasLog: false }}
          />,
        )}
      </ViewsContext>
    </QueryClientProvider>,
  );
  const says = place.textContent;
  leave();
  return says;
}

it("says how long a check took in whole seconds, and carries them into minutes", () => {
  expect(saysOf(4600)).toContain("after 5s");
  expect(saysOf(59_700)).toContain("after 1m 0s");
  expect(saysOf(119_600)).toContain("after 2m 0s");
  expect(saysOf(134_000)).toContain("after 2m 14s");
});

const press = (root: ParentNode, name: string) => {
  const button = [...root.querySelectorAll("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
  );
  expect(button).toBeDefined();
  flushSync(() => button?.click());
};

function preview(log: string) {
  const cache = new QueryClient({ defaultOptions: { queries: { initialData: log } } });
  // SAFETY: the log is already in the cache. Nothing else is asked for.
  const coding = {} as Coding;
  const { place } = draw(
    <Tips>
      <QueryClientProvider client={cache}>
        <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
          {within(coding)(
            <CheckRow
              of={ref}
              name="#12"
              check={{ id: "1", name: "unit", state: "failure", description: null, url: null, took: 1, hasLog: true }}
            />,
          )}
        </ViewsContext>
      </QueryClientProvider>
    </Tips>,
  );

  press(place, "Output of unit");
  return place;
}

async function expand(place: HTMLElement) {
  press(place, "Expand log");
  const dialog = await Effect.runPromise(
    Effect.sync(() => document.querySelector("[role=dialog]")).pipe(
      waitUntil("the log dialog", (value) => value !== null),
    ),
  );
  return dialog;
}

it("folds steps in the preview and shows local times on demand in the larger log", async () => {
  const time = "2026-12-31T21:54:12.0009865Z";
  const log = `${time} ##[group]Setup\nfirst\n##[endgroup]\n##[group]Tests\n##[error]broken\n##[endgroup]`;
  const place = preview(log);
  expect(place.textContent).not.toContain(time);
  expect(place.querySelector("time")).toBeNull();
  expect(place.textContent).toContain("broken");
  expect(place.textContent).not.toContain("first");

  press(place, "Setup");
  expect(place.textContent).toContain("first");

  const dialog = await expand(place);
  expect(dialog.querySelector("time")?.dateTime).toBe(time);
  press(dialog, "Time");
  expect(dialog.querySelector("time")).toBeNull();

  expect(dialog.textContent).toContain("broken");
  press(dialog, "Tests");
  expect(dialog.textContent).not.toContain("broken");
});

it("leaves the phone width for GitLab output until Time is pressed", async () => {
  sizePage({ width: 360, height: 800 });
  afterwards(() => sizePage(WIDE));
  const place = preview(
    "2026-12-31T21:54:12Z section_start:1:test\r\x1b[0KTests\n\x1b[1mFAIL\x1b[0m\nsection_end:2:test\r\x1b[0K",
  );
  expect(place.textContent).not.toContain("section_start");
  const dialog = await expand(place);
  expect(dialog.querySelector("time")).toBeNull();
  expect(dialog.querySelector<HTMLSpanElement>("span[style]")?.style.fontWeight).toBe("bold");
  press(dialog, "Time");
  expect(dialog.querySelector("time")?.textContent).toMatch(/^\d\d:\d\d:\d\d$/);
});
