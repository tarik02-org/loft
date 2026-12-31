import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";
import * as Headers from "effect/http/Headers";

import { makeSite } from "./SiteLive.ts";

const publicHome = (origin: string | undefined) => makeSite({ origin, port: 4400 }).publicHome;

const name = (origin: string | undefined, port: number) => makeSite({ origin, port }).cookie.name;

const besides = (origin: string | undefined) => makeSite({ origin, port: 4400 }).besides("tides.pages.test");

const reached = (origin: string | undefined) => makeSite({ origin, port: 4400 }).isReached;

it.live("is reached only at a public address, with TLS", () =>
  Effect.gen(function* () {
    // Addresses need no DNS.
    expect(yield* reached("https://1.1.1.1")).toBe(true);
    expect(yield* reached("https://10.0.0.7")).toBe(false);
    expect(yield* reached("http://1.1.1.1")).toBe(false);
    expect(yield* reached(undefined)).toBe(false);
  }),
);

it("has one name for the cookie where two servers have one address, and others for others on one machine", () => {
  expect(name("http://nimbus:8080", 4400)).toBe(name("http://nimbus:8080", 4500));
  expect(name("http://nimbus:8080", 4400)).not.toBe(name("http://nimbus:8081", 4400));
  expect(name(undefined, 4400)).not.toBe(name(undefined, 4500));
  expect(name("https://loft.example.com", 4400)).toBe("__Host-loft");
});

it("has other hosts at the same scheme and port", () => {
  expect([besides("https://loft.example.com"), besides("http://nimbus:8080"), besides(undefined)]).toEqual([
    "https://tides.pages.test",
    "http://tides.pages.test:8080",
    "http://tides.pages.test:4400",
  ]);
});

it("knows whether servers anywhere can reach it", () => {
  for (const origin of [
    "https://loft.example.com",
    "https://loft.example.com:8443",
    "https://93.184.216.34",
    "https://[2606:4700:4700::1111]",
    // Names that only begin like an address of a private network.
    "https://10.example.com",
    "https://192.168.example.com",
  ]) {
    expect(publicHome(origin)).toBe(origin);
  }
  for (const origin of [
    undefined,
    "http://loft.example.com",
    "https://localhost",
    "https://nimbus",
    "https://loft.local",
    "https://loft.home.arpa",
    "https://10.0.0.7",
    "https://172.20.1.1",
    "https://192.168.1.5:8443",
    "https://100.100.1.1",
    "https://[::1]",
    "https://[fd00::1]",
    "https://[::ffff:a00:7]",
    "https://0.0.0.0",
    "https://169.254.1.1",
  ]) {
    expect([origin, publicHome(origin)]).toEqual([origin, null]);
  }
});

const PORTAL = "https://tides.pages.example.com";
const isOwn = (origin: string | undefined, headers: Readonly<Record<string, string>>) =>
  makeSite({ origin, port: 4400 }).isOwn(Headers.fromInput(headers));

it("knows its address behind a portal, which says it beside the host of this computer", () => {
  const passed = { host: "localhost:4400", "x-forwarded-host": "tides.pages.example.com" };
  expect(isOwn(PORTAL, passed)).toBe(true);
  expect(isOwn(PORTAL, { ...passed, origin: PORTAL })).toBe(true);
  // A portal gives WebSockets the origin that a dev server knows.
  expect(isOwn(PORTAL, { ...passed, origin: "http://localhost:4400", upgrade: "websocket" })).toBe(true);
});

it("takes no page of another site for its own, whatever is said to be in front", () => {
  const passed = { host: "localhost:4400", "x-forwarded-host": "tides.pages.example.com" };
  const refused: ReadonlyArray<readonly [string | undefined, Readonly<Record<string, string>>]> = [
    // A page cannot add the header to a request for another site.
    [PORTAL, { host: "localhost:4400" }],
    [PORTAL, { host: "localhost:4400", origin: "http://localhost:4400", upgrade: "websocket" }],
    [PORTAL, { ...passed, origin: "https://evil.example" }],
    [PORTAL, { ...passed, origin: "https://evil.example", upgrade: "websocket" }],
    [PORTAL, { ...passed, origin: "http://localhost:3000", upgrade: "websocket" }],
    [PORTAL, { ...passed, origin: "http://localhost:4400" }],
    [PORTAL, { ...passed, "x-forwarded-host": "evil.example", origin: "https://evil.example" }],
    // It can on its own site, also where the name of that leads here by now.
    [PORTAL, { ...passed, host: "evil.example", origin: "https://evil.example" }],
    [PORTAL, { ...passed, host: "evil.example:4400" }],
    // Nobody has said here under which address it is.
    [undefined, { ...passed, origin: PORTAL }],
    [undefined, { ...passed, host: "evil.example" }],
  ];
  expect(refused.filter(([origin, headers]) => isOwn(origin, headers))).toEqual([]);
});
