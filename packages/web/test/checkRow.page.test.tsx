import { draw } from "./draw.ts";

import { within } from "@loft/plugin-coding/client/coding";
import type { Coding } from "@loft/plugin-coding/client/coding";
import { AccountId } from "@loft/plugin-coding/contract/Forge";
import { CheckRow } from "@loft/plugin-coding/web/CheckRow";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
