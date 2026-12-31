import { openApp } from "./app.ts";

import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { TurnedOff } from "@loft/domain/TurnedOff";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

const made = (name: string, target: Environment["target"]): Environment => ({
  id: EnvironmentId.make(name),
  name: EnvironmentName.make(name),
  target,
  zones: NO_ZONE,
});
const [FAR, HERE] = [made("nimbus", { _tag: "Ssh", host: "nimbus.example" }), made("local", { _tag: "Local" })];

const rowOf = (name: string) =>
  document.querySelector(`[aria-label="More for ${name}"]`)?.closest("[data-setting]")?.textContent ?? "";
const entries = () => [...document.querySelectorAll("[role=menuitem]")].map((one) => one.textContent);

it("turns an environment over SSH off and on in the menu of its row, and no other", async () => {
  let off: ReadonlyArray<TurnedOff> = [];
  const app = await openApp(["garden"], (loft) => {
    loft.answer("computers.waiting", () => []);
    loft.answer("environments.vitals", () => [[]]);
    loft.answer("turnedOff.list", () => off);
    loft.answer("turnedOff.set", ({ isOff, ...row }) => {
      off = isOff ? [...off, row] : off.filter((one) => one.row !== row.row);
    });
    loft.answer("environments.list", () => [
      off.some(({ row }) => row === FAR.id) ? { ...FAR, isTurnedOff: true } : FAR,
      HERE,
    ]);
  });
  window.history.pushState(null, "", "/environments");
  await app.press("More for nimbus");
  await app.press("Turn off");
  await app.until("it to be off", () => rowOf("nimbus").includes("Turned off"));
  expect(off).toEqual([{ page: "environments", row: FAR.id }]);

  // Nobody can look at its key now.
  await app.press("More for nimbus");
  await app.until("its menu", () => entries().some((text) => text.includes("Turn on")));
  expect(entries().some((text) => text.includes("Check key"))).toBe(false);
  await app.press("Turn on");
  await app.until("it to be on", () => !rowOf("nimbus").includes("Turned off"));
  expect(off).toEqual([]);
  await app.press("More for local");
  await app.until("the menu of the other one", () => entries().length > 0);
  expect(entries().some((text) => text.includes("Turn o"))).toBe(false);
});
