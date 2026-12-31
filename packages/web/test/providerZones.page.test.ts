import { openApp } from "./app.ts";

import type { MarkedProvider, Provider } from "@loft/domain/Provider";
import { GivenProviderName } from "@loft/domain/Provider";
import type { Zone } from "@loft/domain/Zone";
import { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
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
const marked = (): MarkedProvider => ({ name: NAME, usual: null, own: null, zones });
const app = await openApp(["tides"], (loft) => {
  loft.answer("zones.list", () => [WORK, HOME]);
  loft.answer("providers.list", () => [provider]);
  loft.answer("providers.presets", () => []);
  loft.answer("providers.marks", () => [marked()]);
  loft.answer("providers.setZones", (wanted) => {
    ({ zones } = wanted);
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
