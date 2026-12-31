import { EnvironmentId } from "@loft/domain/Environment";
import { expect, it } from "vite-plus/test";

import { BrowserId } from "../src/Browser.ts";
import { addressOf, isNewer, isOfEnvironment, ledPage, withMissed } from "../src/client/leading.ts";
import type { HeardMissed } from "../src/client/leading.ts";
import type { Missed, PortHere, PortsHere } from "../src/Port.ts";

const port = (number: number, ...addresses: ReadonlyArray<string>): PortHere => ({
  port: number,
  program: null,
  isListening: true,
  isOwn: true,
  isOpen: false,
  addresses,
});
const environment = (name: string, isMain: boolean, ...ports: ReadonlyArray<PortHere>): PortsHere => ({
  environmentId: EnvironmentId.make(name),
  name,
  isMain,
  ports,
});
const nimbus = environment("nimbus", true, port(5173, "https://app.example.com", "app.test"), port(8000));
const studio = environment("studio", false, port(5173, "*.example.com", "shop.test:8080"));

const of = (address: string) => {
  const led = ledPage(address, [nimbus, studio]);
  return led === undefined ? undefined : `${led.at.name}:${led.number}${led.isReplaced ? " replaced" : ""}`;
};
const missed = (number: number, why: Missed["why"], at = 0): HeardMissed => ({
  at,
  browserId: BrowserId.make("one"),
  environmentId: nimbus.environmentId,
  name: "nimbus",
  port: number,
  why,
});

it("knows whose port a page is, by the names of environments and by addresses that stand for one", () => {
  const cases = {
    "http://localhost:5173/a?b": "nimbus:5173",
    "http://127.0.0.1:8000/": "nimbus:8000",
    "http://studio.localhost:9/": "studio:9",
    "http://elsewhere.localhost:5173/": undefined,
    "https://app.example.com/login": "nimbus:5173 replaced",
    "http://app.example.com/": "studio:5173 replaced",
    "https://app.example.com:8443/": undefined,
    "http://app.test/": "nimbus:5173 replaced",
    "https://app.test/": "nimbus:5173 replaced",
    "http://shop.test:8080/": "studio:5173 replaced",
    "https://shop.test:8080/": undefined,
    "https://example.com/": undefined,
    "chrome://newtab/": undefined,
    "": undefined,
  };
  expect(Object.fromEntries(Object.keys(cases).map((address) => [address, of(address)]))).toEqual(cases);
});

it("opens the main environment as localhost, and others by their names", () => {
  expect([addressOf(nimbus, 5173), addressOf(studio, 80)]).toEqual([
    "http://localhost:5173/",
    "http://studio.localhost:80/",
  ]);
  expect(["http://localhost:1/", "http://a.localhost/", "https://localhost.example.com/"].map(isOfEnvironment)).toEqual(
    [true, true, false],
  );
});

it("keeps the last word about each port that pages wanted", () => {
  const all = [missed(1, "closed"), missed(2, "notOpen"), missed(1, "notOpen")].reduce(withMissed, []);
  expect(all.map(({ port: number, why }) => [number, why])).toEqual([
    [2, "notOpen"],
    [1, "notOpen"],
  ]);
});

it("believes a look at the ports only if it can have begun after a page got nothing", () => {
  const heard = missed(1, "closed", 10_000);
  expect([9000, 10_200, 12_000].map((lookedAt) => isNewer(lookedAt, heard))).toEqual([false, false, true]);
});
