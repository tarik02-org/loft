import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { FormDialog, ViewDialog } from "@loft/ui/dialogs";
import { Field } from "@loft/ui/fields";
import { Tips } from "@loft/ui/Tip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import type { ReactNode } from "react";
import { expect, it } from "vite-plus/test";

const isInside = (element: Element | null) => element !== null && element.closest("[role=dialog]") !== null;
/** What has the focus once a dialog is there that was opened by a press. */
async function focusedIn(dialog: ReactNode) {
  draw(
    <QueryClientProvider client={new QueryClient()}>
      <Tips>{dialog}</Tips>
    </QueryClientProvider>,
  );
  return await Effect.runPromise(
    Effect.sync(() => document.activeElement).pipe(waitUntil("the focus in the dialog", isInside)),
  );
}

it("puts the focus on a dialog itself, and not on a link that it begins with", async () => {
  const focused = await focusedIn(
    <ViewDialog title="A secret" closing="Close" onClose={() => undefined}>
      <a href="/providers">cpa</a>
    </ViewDialog>,
  );
  expect(focused?.getAttribute("role")).toBe("dialog");
});

it("puts the focus into the field that a dialog begins with", async () => {
  const focused = await focusedIn(
    <FormDialog title="New" onSubmit={() => Promise.resolve()} onClose={() => undefined}>
      <Field label="Name" name="name" />
    </FormDialog>,
  );
  expect(focused?.getAttribute("name")).toBe("name");
});
