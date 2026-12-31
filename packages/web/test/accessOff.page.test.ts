import { answerAccesses } from "./accesses.ts";
import { openApp } from "./app.ts";

import type { TurnedOff } from "@loft/domain/TurnedOff";
import { expect, it } from "vite-plus/test";

const TIDES = {
  id: "5b0c0000-0000-4000-8000-000000000001",
  name: "Tide watcher",
  limits: [{ level: "read", reach: { _tag: "Everywhere" } }],
  leadsTo: "https://tides.example/callback",
  createdAt: 1,
  usedAt: null,
  expiresAt: null,
};
const rowOf = (name: string) =>
  document.querySelector(`[aria-label="More for ${name}"]`)?.closest("[data-setting]")?.textContent ?? "";

it("turns an access from outside off and on in the menu of its row", async () => {
  let off: ReadonlyArray<TurnedOff> = [];
  const app = await openApp(["garden"], (loft) => {
    answerAccesses(loft, TIDES);
    loft.answer("turnedOff.list", () => off);
    loft.answer("turnedOff.set", ({ isOff, ...row }) => {
      off = isOff ? [...off, row] : off.filter((one) => one.row !== row.row);
    });
  });
  window.history.pushState(null, "", "/?settings=security");
  await app.until("the access", () => rowOf(TIDES.name).includes("tides.example"));
  await app.press(`More for ${TIDES.name}`);
  await app.press("Turn off");
  await app.until("it to be off", () => rowOf(TIDES.name).includes("Turned off"));
  expect(off).toEqual([{ page: "security", row: TIDES.id }]);
  await app.press(`More for ${TIDES.name}`);
  await app.press("Turn on");
  await app.until("it to be on", () => !rowOf(TIDES.name).includes("Turned off"));
  expect(off).toEqual([]);
});
