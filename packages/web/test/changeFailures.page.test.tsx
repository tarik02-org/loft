import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { SHOWN_HERE, useSteadyMutation } from "@loft/plugin/client/change";
import { FailuresContext } from "@loft/plugin/host/failures";
import { Toasts, showFailure } from "@loft/ui/toasts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import type { ReactNode } from "react";
import { expect, it } from "vite-plus/test";

const asked = (what: ReactNode) => (
  <FailuresContext value={showFailure}>
    <QueryClientProvider client={new QueryClient()}>{what}</QueryClientProvider>
  </FailuresContext>
);

type Rename = ReturnType<typeof useRename>["mutate"];
const useRename = (answer: Promise<void>) =>
  useSteadyMutation<void, string, unknown>({
    mutationFn: async (name) => {
      await answer;
      throw new Error(`${name} is taken`);
    },
  });
const Renaming = ({
  answer,
  onReady,
}: {
  readonly answer: Promise<void>;
  readonly onReady: (rename: Rename) => void;
}) => {
  onReady(useRename(answer).mutate);
  return null;
};
const words = () => document.body.textContent;

it("tells of each change that fails, also of those of a menu that is gone by then", async () => {
  draw(asked(<Toasts />));
  const { promise, resolve } = Promise.withResolvers<void>();
  let rename: Rename | undefined;
  const { leave } = draw(
    asked(
      <Renaming
        answer={promise}
        onReady={(ready) => {
          rename = ready;
        }}
      />,
    ),
  );
  for (const name of ["Pears", "Plums"]) {
    rename?.(name, { failed: "Couldn't rename the project" });
  }
  rename?.("Figs", { failed: SHOWN_HERE });
  leave();
  expect(words()).toBe("");
  resolve();
  const told = ["Pears", "Plums"].map((name) => `Couldn't rename the project: ${name} is taken`);
  await Effect.runPromise(
    Effect.sync(words).pipe(waitUntil("both to be told", (text) => told.every((one) => text.includes(one)))),
  );
  expect(words()).not.toContain("Figs");
});

it("tells of one that fails after another was begun, which its component does not hear of any more", async () => {
  draw(asked(<Toasts />));
  let rename: Rename | undefined;
  draw(
    asked(
      <Renaming
        answer={Promise.resolve()}
        onReady={(ready) => {
          rename = ready;
        }}
      />,
    ),
  );
  rename?.("Quinces", { failed: SHOWN_HERE });
  rename?.("Medlars", { failed: SHOWN_HERE });
  await Effect.runPromise(
    Effect.sync(words).pipe(waitUntil("the first to be told", (text) => text.includes("Quinces is taken"))),
  );
  expect(words()).not.toContain("Medlars");
});
