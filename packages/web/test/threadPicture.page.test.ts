import { openApp } from "./app.ts";

import { USUAL } from "@loft/domain/Theme";
import type { Chosen } from "@loft/domain/Theme";
import { beforeEach, expect, it } from "vite-plus/test";

// What the picture of the settings shows as somebody chooses how questions look.

let chosen: Chosen = { ...USUAL, motion: "on" };
let revision = 1;
const app = await openApp(["tides"], (server) => {
  server.answer("themes.appearance", () => ({ revision, themes: [], chosen }));
  server.answer("themes.change", (change) => {
    revision += 1;
    chosen = change.chosen ?? chosen;
    return { revision, themes: [], chosen };
  });
});
/** Without the labels of the fields beside it. */
const pictured = () => document.querySelector("[role=dialog] [data-anchored-scroll]")?.textContent ?? "";
beforeEach(async () => {
  window.history.pushState(null, "", "/?settings=view");
  await app.until("the picture", () => pictured() !== "");
});

it("has an answer written once as somebody chooses how it comes, and then leaves it there", async () => {
  await app.press("By paragraph");
  await app.until("the first words", () => pictured().includes("There was no index") && !pictured().includes("steps"));
  await app.until("the end of it", () => pictured().includes("steps"));
  expect(pictured()).toContain("I left it as it is.");
  await app.until("the work folded", () => !pictured().includes("Ran 1 command"));
});

const [NEXT, ALL] = ["When do I add the index?", "0 of 2 answered"];
it("shows how questions are asked without what was chosen, and then with it", async () => {
  expect(pictured()).not.toContain(NEXT);
  await app.press("All at once");
  await app.until("the questions", () => pictured().includes(NEXT));
  expect(pictured()).not.toContain(ALL);
  await app.until("all of them", () => pictured().includes(ALL));
  expect(app.server.asked("themes.change").at(-1)?.chosen).toMatchObject({ questions: "list" });
});

it("shows what was said to them as a message, and then as a row", async () => {
  await app.press("As a row");
  await app.until("the message", () => pictured().includes("You answered"));
  await app.until("the row", () => pictured().includes("Answered 2 questions"));
  expect(pictured()).not.toContain("You answered");
});
