import type { Price } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { lookIn } from "./catalog.ts";
import type { Entry } from "./Knowledge.ts";

const price = (input: number): Price => ({ input, output: 1, cacheRead: 1, cacheWrite: 1, tiers: [] });
const speaks = (baseUrl: string) => [{ protocol: "anthropic-messages" as const, baseUrl }];
const WORDS = { takes: ["text"], makes: ["text"] } as const;
const makers: ReadonlyArray<Entry> = [
  { ...WORDS, id: "maker/big-5.6", name: "Big", window: 1000, longestInput: 900 },
  { ...WORDS, id: "other/small-1", name: "Small", window: 500 },
];
const looking = lookIn({
  day: "2026-12-31",
  addresses: new Map([
    ["https://api.maker.com", ["maker", "maker-plan"]],
    ["https://router.com/api", ["router"]],
    ["https://nothing-known.com", ["unread"]],
  ]),
  makers,
  services: new Map([
    [
      "maker",
      {
        id: "maker",
        speaks: speaks("https://api.maker.com/v1"),
        models: [
          { ...WORDS, id: "big-5.6", window: 1000, price: price(4), efforts: ["low"], protocol: "anthropic-messages" },
          { ...WORDS, id: "big-5.6-20261001", made: "maker/big-5.6", price: price(5), protocol: "anthropic-messages" },
          { ...WORDS, id: "small-1", made: "other/small-1", price: price(7) },
        ],
      },
    ],
    [
      "router",
      {
        id: "router",
        speaks: speaks("https://router.com/api/v1"),
        models: [
          {
            ...WORDS,
            id: "maker/big-5.6",
            made: "maker/big-5.6",
            window: 800,
            price: price(6),
            protocol: "anthropic-messages",
          },
          { ...WORDS, id: "~big-latest", made: "maker/big-5.6", isRetired: true, protocol: "anthropic-messages" },
        ],
      },
    ],
  ]),
});
const GATEWAY = "https://gateway.example.com";
const seen = (baseUrl: string, id: string) =>
  looking.find(baseUrl, id).map(({ isOfService, window, price: cost }) => [isOfService, window, cost?.input ?? null]);

it("has what the very service says first, and then the maker, whatever the service calls the model", () => {
  expect(seen("https://router.com/api/", "maker/big-5.6")).toEqual([
    [true, 800, 6],
    [false, 1000, 4],
    [false, 1000, null],
  ]);
  expect(seen("https://router.com/api/v1", "~big-latest")[1]).toEqual([false, 1000, 4]);
  // Where a protocol is spoken, before the version, as libraries want it.
  expect(looking.find("https://router.com/api/v1", "maker/big-5.6")[0]?.spoken).toEqual({
    protocol: "anthropic-messages",
    baseUrl: "https://router.com/api",
  });
});

it("knows a model through any gateway by its maker, and only by its whole name", () => {
  const big = [
    [false, 1000, 4],
    [false, 1000, null],
  ];
  expect(seen(GATEWAY, "big-5-6")).toEqual(big);
  expect(seen(GATEWAY, "maker/Big-5.6")).toEqual(big);
  // Its maker's own service tells of this one alone.
  expect(seen(GATEWAY, "big-5.6-20261001")).toEqual([
    [false, null, 5],
    [false, 1000, null],
  ]);
  expect(seen(GATEWAY, "big-5-6-fast")).toEqual([]);
  expect(seen(GATEWAY, "acme/big-5.6")).toEqual([]);
});

it("takes nobody's price for that of the maker", () => {
  // `maker` sells it, but has not made it.
  expect(seen(GATEWAY, "small-1")).toEqual([[false, 500, null]]);
});

it("lists what a service offers now, and knows of services that it has nothing else of", () => {
  expect(looking.modelsAt("https://router.com/api")).toEqual(["maker/big-5.6"]);
  expect(looking.servicesAt("https://nothing-known.com/v1")).toEqual(["unread"]);
  expect(seen("https://nothing-known.com", "big-5.6")).toHaveLength(2);
  expect(looking.servicesAt(GATEWAY)).toEqual([]);
  expect(looking.makerOf("maker/big-5.6")).toBe("maker");
});

const made = (baseUrl: string, id: string) => looking.find(baseUrl, id).map((one) => one.made)[0];
it("says whose a model is, as the service says itself or by its whole name, and nothing of one it does not know", () => {
  expect(made("https://router.com/api", "~big-latest")).toBe("maker/big-5.6");
  expect(made(GATEWAY, "big-5-6")).toBe("maker/big-5.6");
  expect(made(GATEWAY, "maker/big-5.6")).toBe("maker/big-5.6");
  expect(made(GATEWAY, "big-5.6-fast")).toBeUndefined();
});
