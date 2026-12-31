import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";

import { ProgramPage } from "../src/components/programs/ProgramPage.tsx";
import { PLAN_ID } from "../src/start/plan.ts";

const cover = () => document.getElementById(PLAN_ID);

it("is not under what is drawn while the app loads", async () => {
  document.body.insertAdjacentHTML("afterbegin", `<div id="${PLAN_ID}"></div>`);
  expect(cover()).not.toBeNull();
  draw(
    <QueryClientProvider client={new QueryClient()}>
      <ProgramPage />
    </QueryClientProvider>,
  );
  await Effect.runPromise(Effect.sync(cover).pipe(waitUntil("the page alone", (found) => found === null)));
});
