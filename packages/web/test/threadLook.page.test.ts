import { openApp } from "./app.ts";

import { USUAL } from "@loft/domain/Theme";
import type { Chosen } from "@loft/domain/Theme";
import { expect, it } from "vite-plus/test";

import { bash, says } from "@loft/client/testing/turns";

let chosen: Chosen = { ...USUAL, toolCalls: "each", thinking: "hidden" };
let revision = 1;
const app = await openApp(["tides", "ebb"], (server) => {
  server.answer("themes.appearance", () => ({ revision, themes: [], chosen }));
  server.answer("themes.change", (change) => {
    chosen = change.chosen ?? chosen;
    revision += 1;
    return { revision, themes: [], chosen };
  });
});

it("has threads as they are chosen in the settings, where they are changed at once", async () => {
  app.say("tides", "idle", [
    { _tag: "User", text: "When is high water?" },
    says("", [bash("a", "tide --next")], "The harbor has a table"),
    says("At noon."),
  ]);
  await app.open("tides");
  await app.sees("At noon.");
  await app.sees("tide --next");
  expect(app.count("The harbor has a table")).toBe(0);
  window.history.pushState(null, "", "/threads/tides?settings=appearance");
  await app.press("Folded");
  await app.until("the change", () => app.server.asked("themes.change").at(-1)?.chosen?.toolCalls === "folded");
  expect(app.server.asked("themes.change").at(-1)?.chosen).toMatchObject({ thinking: "hidden", answers: "written" });
});

it("unfolds the work of a turn from the row under its answer where the line is hidden", async () => {
  chosen = { ...USUAL, thinking: "hidden", workLine: "hidden" };
  revision += 1;
  app.server.tell("changes.watch", [["themes"]]);
  await app.open("tides");
  await app.until("no line of the turn", () => app.count("Worked for") === 0);
  const work = () => app.buttonsSaying("1 step")[0];
  await app.until("the work under the answer", () => work() !== undefined);
  expect(app.count("tide --next")).toBe(0);
  work()?.click();
  await app.sees("tide --next");
});

it("says under the answer of a stopped turn that it was stopped, with nothing above it", async () => {
  app.say("ebb", "stopped", [
    { _tag: "User", text: "When is low water?" },
    says("", [bash("b", "tide --low")]),
    says("At six"),
  ]);
  app.say("ebb", "idle", [{ _tag: "User", text: "Go on." }, says("In the morning.")]);
  await app.open("ebb");
  await app.sees("In the morning.");
  const [work] = app.buttonsSaying("Stopped after");
  expect(work?.textContent).toContain("1 step");
  expect(app.count("You stopped")).toBe(0);
  work?.click();
  await app.sees("tide --low");
});
