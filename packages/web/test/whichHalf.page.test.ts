import { coding } from "./runningPlugin.ts";

import type { PluginInfo } from "@loft/domain/Plugin";
import type { Plugin } from "@loft/plugin/Plugin";
import { makerFor } from "@loft/plugin/Plugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { makeBuiltApart } from "../src/plugins/builtApart.ts";

/** A module as the server has it, whose plugin is called so. */
const at = (name: string) => `data:text/javascript,export default globalThis.made(${JSON.stringify(name)})`;
const [OWN, FIRST, SECOND] = [at("of Loft"), at("the first"), at("the second")];
const linkTo = (whose: string, address: string) => `<link ${whose}="coding" href='${address}'>`;

/** A page with these links in it, and what is installed there one after the other. */
const open = (...links: ReadonlyArray<string>) => {
  document.head.innerHTML = links.join("");
  const did: Array<string> = [];
  const follow = makeBuiltApart({
    install: ({ name }: Plugin) => Effect.sync(() => void did.push(name)),
    remove: (id, failed) => Effect.sync(() => void did.push(failed ?? `no ${id}`)),
  });
  return { did, follow };
};
const swapped = (app?: string): PluginInfo => ({
  ...coding,
  version: "2.0.0",
  inPlaceOf: "Coding",
  ...(app === undefined ? {} : { app }),
});

beforeEach(() => {
  vi.stubGlobal("made", (name: string) =>
    makerFor<never>()({ id: "coding", name, description: "", layer: Layer.empty }),
  );
});

it("begins with the half that the page names, whatever this device knows from the last time", () =>
  Effect.gen(function* () {
    const { did, follow } = open(linkTo("data-plugin", OWN), linkTo("data-in-place", SECOND));
    yield* follow([swapped(FIRST)], false);
    // The server says the same, so nothing starts anew.
    yield* follow([swapped(SECOND)], true);
    expect(did).toEqual(["the second"]);
  }).pipe(Effect.runPromise));

it("begins with Loft's own where what was in its place is gone since", () =>
  Effect.gen(function* () {
    const { did, follow } = open(linkTo("data-plugin", OWN));
    yield* follow([swapped(FIRST)], false);
    yield* follow([coding], true);
    expect(did).toEqual(["of Loft"]);
  }).pipe(Effect.runPromise));

it("has Loft's own back in a page that came with another in its place", () =>
  Effect.gen(function* () {
    const sheet = `<link data-plugins='${FIRST}'>`;
    const { did, follow } = open(linkTo("data-plugin", OWN), linkTo("data-in-place", FIRST), sheet);
    yield* follow([swapped(FIRST)], true);
    yield* follow([coding], true);
    expect(did).toEqual(["the first", "of Loft"]);
  }).pipe(Effect.runPromise));

it("has none where the one in its place has none", () =>
  Effect.gen(function* () {
    const { did, follow } = open(linkTo("data-plugin", OWN));
    yield* follow([swapped()], false);
    yield* follow([swapped()], true);
    expect(did).toEqual([]);
  }).pipe(Effect.runPromise));

it("removes the old half when the new module fails to load, until a working build arrives", () =>
  Effect.gen(function* () {
    const failed = "data:text/javascript,throw new Error('not available')";
    const { did, follow } = open(
      linkTo("data-plugin", OWN),
      linkTo("data-in-place", FIRST),
      `<link data-plugins="${failed}">`,
    );
    yield* follow([swapped(FIRST)], false);
    yield* follow([swapped(failed)], true);
    yield* follow([swapped(failed)], true);
    yield* follow([coding], true);
    expect(did).toEqual(["the first", expect.stringContaining("Reload the page"), "of Loft"]);
  }).pipe(Effect.runPromise));
