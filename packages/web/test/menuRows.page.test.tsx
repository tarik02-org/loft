import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { MenuAt } from "@loft/ui/ContextMenu";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { createStore, useStore } from "zustand";

const menu = createStore<ReadonlyArray<string>>(() => ["Winds", "Winds", "Tides"]);
const onSelect = () => undefined;
const Shown = () => (
  <MenuAt
    entries={useStore(menu).map((label) => ({ label, onSelect }))}
    at={{ x: 0, y: 0 }}
    open
    onOpenChange={onSelect}
  />
);
const rows = () => [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);

it.live("shows each of two that have one name once, also as their order changes", () =>
  Effect.gen(function* () {
    draw(<Shown />);
    yield* Effect.sync(rows).pipe(waitUntil("the menu", (all) => all.length > 0));
    expect(rows()).toEqual(["Winds", "Winds", "Tides"]);
    flushSync(() => {
      menu.setState(["Tides", "Winds", "Winds"], true);
    });
    expect(rows()).toEqual(["Tides", "Winds", "Winds"]);
  }),
);
