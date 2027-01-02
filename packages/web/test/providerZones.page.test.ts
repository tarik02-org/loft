import { openApp } from "./app.ts";

import type { MarkedProvider, Provider } from "@loft/domain/Provider";
import { GivenProviderName } from "@loft/domain/Provider";
import type { Zone } from "@loft/domain/Zone";
import { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { NO_TURN_LIMITS } from "@loft/domain/TurnSlot";
import type { TurnLimits } from "@loft/domain/TurnSlot";
import { expect, it } from "vite-plus/test";

const WORK: Zone = { id: ZoneId.make("work"), name: "Work", isUsual: true, settings: {} };
const HOME: Zone = { ...WORK, id: ZoneId.make("home"), name: "Home", isUsual: false };
const NAME = GivenProviderName.make("harbour");
const provider: Provider = {
  name: NAME,
  baseUrl: "https://models.example/v1",
  protocol: null,
  credential: null,
  ownsKey: false,
  headers: [],
  offersAll: true,
  variable: null,
  models: [],
};
let zones: Zones = ALL_ZONES;
let limits: TurnLimits = NO_TURN_LIMITS;
const marked = (): MarkedProvider => ({ name: NAME, usual: null, own: null, zones, turnLimits: limits });
const app = await openApp(["tides"], (loft) => {
  loft.answer("zones.list", () => [WORK, HOME]);
  loft.answer("providers.list", () => [provider]);
  loft.answer("providers.presets", () => []);
  loft.answer("providers.marks", () => [marked()]);
  loft.answer("providers.setZones", (wanted) => {
    ({ zones } = wanted);
  });
  loft.answer("providers.setTurnLimits", (wanted) => {
    ({ limits } = wanted);
  });
});

/** Presses something in the dialog in front, which lies over that of the settings. */
const press = async (name: string) => {
  const button = () =>
    [...([...document.querySelectorAll("[role=dialog]")].at(-1)?.querySelectorAll("button") ?? [])].find(
      ({ textContent }) => textContent === name,
    );
  await app.until(`${name} to press`, () => button()?.disabled === false);
  button()?.click();
};

it("is for all zones at first, and for all but one once that is said, which then does not list it", async () => {
  window.history.pushState(null, "", "/?settings=apis");
  await app.sees("models.example/v1 · All zones");
  await app.press("More for harbour");
  await app.press("Zones…");
  await press("Home");
  await press("Save");
  await app.sees("models.example/v1 · All except Home");
  expect(zones).toEqual({ _tag: "All", except: [HOME.id] });
  window.history.pushState(null, "", `/?settings=models&place=${HOME.id}`);
  await app.sees("No providers in this zone.");
});

it("says how many threads may work at once with it, and takes that back", async () => {
  window.history.pushState(null, "", "/?settings=apis");
  await app.press("More for harbour");
  await app.press("Limits…");
  await app.fill("Threads at a time", "2");
  await press("Save");
  await app.sees("2 at a time");
  expect(limits).toEqual({ all: 2, models: {} });

  await app.press("More for harbour");
  await app.press("Limits…");
  await app.fill("Threads at a time", "");
  await press("Save");
  await app.until("no limit", () => app.count("2 at a time") === 0);
  expect(limits).toEqual(NO_TURN_LIMITS);
});
