import { openApp } from "./app.ts";

import { afterEach, expect, it, vi } from "vite-plus/test";

import { isLineGood } from "../src/connection/line.ts";
import { bringApp } from "../src/start/bringApp.ts";
import { KEPT_AS, isKnownHere } from "../src/start/plan.ts";

const FILE = "/assets/app-abcd1234.js";
const nameApp = () => {
  document.head.insertAdjacentHTML("beforeend", `<link data-inside href="${FILE}">`);
};
const isComing = () => document.querySelector(`link[rel=modulepreload][href="${FILE}"]`) !== null;

const over = (connection: object | undefined) => {
  vi.stubGlobal("navigator", { connection });
  return isLineGood();
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it("has the app on its way while somebody signs in, and shows it once they have", async () => {
  nameApp();
  const app = await openApp(["garden"], (server) => {
    server.isSignedOut = true;
  });
  await app.sees("Sign in to Loft");
  await app.until("the app on its way", isComing);
  expect(app.server.asked("threads.list")).toEqual([]);

  const [password] = document.querySelectorAll<HTMLInputElement>("input[type=password]");
  Object.assign(password ?? {}, { value: "tides at dawn" });
  await app.touch("Sign in");
  await app.until("the app", () => document.querySelector("nav[aria-label=Projects]") !== null);
  expect(isKnownHere()).toBe(true);
});

it("fetches nothing ahead on a line that is slow or paid for", () => {
  expect(over({ saveData: true, effectiveType: "4g" })).toBe(false);
  expect(over({ saveData: false, effectiveType: "3g" })).toBe(false);
  expect(over({ saveData: false, effectiveType: "4g" })).toBe(true);
  // Safari and Firefox do not say.
  expect(over(undefined)).toBe(true);
});

it("asks for the app before any script has come only where somebody is known", async () => {
  document.head.replaceChildren();
  nameApp();
  localStorage.clear();
  await import("../page/bringApp.ts");
  expect(isComing()).toBe(false);

  localStorage.setItem(KEPT_AS, "[]");
  vi.resetModules();
  await import("../page/bringApp.ts");
  expect(isComing()).toBe(true);

  // What only other pages need stays where it is.
  document.head.innerHTML = ["list", "start", "thread"].map((page) => `<link data-inside="${page}">`).join("");
  window.history.pushState(null, "", "/threads/garden");
  bringApp();
  const asked = [...document.querySelectorAll<HTMLElement>("link[rel=modulepreload]")];
  expect(asked.map(({ dataset }) => dataset["inside"])).toEqual(["thread"]);
});
