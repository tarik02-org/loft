import { openApp } from "./app.ts";
import { leave, openAgain } from "./closed.ts";

import { stays } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";

it("does not begin without its style sheet, and tells the server of it once it has one", async () => {
  const sheet = document.head.querySelector("style");
  sheet?.remove();
  // As `page/firstFiles.ts` keeps it.
  sessionStorage.setItem("loft/missing", "/assets/entry-one.css");
  await openApp(["tides"]);
  const drawn = Effect.sync(() => document.querySelector("#root")?.childElementCount);
  expect(await Effect.runPromise(drawn.pipe(stays((count) => count === 0)))).toBe(0);

  document.head.append(sheet ?? "");
  const app = await openAgain(["tides"], () => undefined);
  await app.open("tides");
  leave();
  await app.until("a word of it", () =>
    app.server
      .asked("diagnostics.report")
      .some(({ logs }) => logs.some(({ fault }) => fault?.includes("/assets/entry-one.css"))),
  );
  expect(sessionStorage.getItem("loft/missing")).toBeNull();
});
