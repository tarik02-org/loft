import { afterAll, beforeAll, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { queryClient } from "#/connection/client.ts";
import { runIn } from "#/connection/place.ts";
import { placeOf } from "#/testing/place.ts";
import { textQuery, troubleOf } from "./files.ts";

const ANSWERS: Readonly<Record<string, () => Response>> = {
  "/whole": () => new Response("high water"),
  "/part": () => new Response("h", { status: 206 }),
  "/empty": () => new Response(null, { status: 416 }),
  "/gone": () => new Response("Not found", { status: 404 }),
  "/away": () => new Response("The sandbox is asleep", { status: 503 }),
  "/silent": () => new Response("", { status: 502 }),
};

beforeAll(() => {
  runIn(placeOf());
  vi.stubGlobal("fetch", (address: URL) => {
    const answer = ANSWERS[new URL(address).pathname];
    return answer === undefined ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(answer());
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

it.effect("says why a file cannot be had, in the server's words where it has some", () =>
  Effect.gen(function* () {
    const paths = [...Object.keys(ANSWERS), "/nowhere"];
    expect(
      Object.fromEntries(yield* Effect.forEach(paths, (path) => Effect.map(troubleOf(path), (said) => [path, said]))),
    ).toEqual({
      "/whole": undefined,
      "/part": undefined,
      "/empty": undefined,
      "/gone": "This file no longer exists",
      "/away": "The sandbox is asleep",
      "/silent": "This file can't be read right now",
      "/nowhere": "Loft's server isn't responding",
    });
  }),
);

const read = (path: string) => Effect.promise(() => queryClient.fetchQuery(textQuery(path, 0, true)).catch(String));

it.effect("reads a text, and says why it could not", () =>
  Effect.gen(function* () {
    expect(yield* read("/whole")).toBe("high water");
    expect(yield* read("/away")).toBe("NotRead: The sandbox is asleep");
    expect(yield* read("/silent")).toBe("NotRead: Couldn't load the file");
  }),
);
