import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { SearchField, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Tip, Tips } from "@loft/ui/Tip";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// What `SearchList` settles where Base UI would do otherwise.

/** A field with rows below it, each with a tooltip, as lists in the app have them. */
async function openList(rows: ReadonlyArray<string>) {
  const chosen: Array<string> = [];
  const List = () => {
    const [words, setWords] = useState("");
    return (
      <SearchList items={rows} words={words} onWords={setWords}>
        <SearchField aria-label="Search" />
        <SearchRows>
          {rows.map((row) => (
            <Tip key={row} says={`About ${row}`}>
              <SearchRow value={row} onClick={() => chosen.push(row)}>
                {row}
              </SearchRow>
            </Tip>
          ))}
        </SearchRows>
      </SearchList>
    );
  };
  const { place } = draw(
    <Tips>
      <List />
    </Tips>,
  );
  const field = place.querySelector("input");
  if (field === null) {
    throw new Error("There is no field");
  }
  /** The row that the field names to screen readers. */
  const named = () => document.getElementById(field.getAttribute("aria-activedescendant") ?? "")?.textContent;
  const namedIs = (row: string | undefined) =>
    Effect.runPromise(waitUntil(`the field names ${row}`, (found) => found === row)(Effect.sync(named)));
  await namedIs(rows[0]);
  return {
    chosen,
    named,
    namedIs,
    /** Answers whether the browser is kept from what it would do with the key. */
    press: (key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      flushSync(() => {
        field.dispatchEvent(event);
      });
      return event.defaultPrevented;
    },
  };
}

it("names the row that Enter chooses, which has a tooltip, and chooses the first one at once", async () => {
  const { chosen, press, namedIs } = await openList(["one", "two", "three"]);
  press("Enter");
  expect(chosen).toEqual(["one"]);
  press("ArrowDown");
  await namedIs("two");
  press("Enter");
  expect(chosen).toEqual(["one", "two"]);
});

it("leaves a space in an empty field to the text", async () => {
  const { chosen, press } = await openList(["one", "two"]);
  expect(press(" ")).toBe(false);
  expect(chosen).toEqual([]);
});

it("leaves Home and End to the text, and stays on its row", async () => {
  const { named, namedIs, press } = await openList(["one", "two", "three"]);
  press("ArrowDown");
  await namedIs("two");
  expect([press("End"), named(), press("Home"), named()]).toEqual([false, "two", false, "two"]);
});

it("sends no form with Enter where nothing was found", async () => {
  const { chosen, press } = await openList([]);
  expect(press("Enter")).toBe(true);
  expect(chosen).toEqual([]);
});
