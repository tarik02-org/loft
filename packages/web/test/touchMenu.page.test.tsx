import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";

const onSelect = () => undefined;
/** One of a text that is read, and one of a row that is pressed. */
const Both = () => (
  <>
    <ContextMenu entries={() => [{ label: "Of the text", onSelect }]} render={<div />}>
      <p>High at nine</p>
    </ContextMenu>
    <ContextMenu entries={() => [{ label: "Of the row", onSelect }]} render={<div />}>
      <button type="button">
        <span>Tides</span>
      </button>
    </ContextMenu>
  </>
);

/** Without the styles of the app, which say what can be selected. */
function drawBoth() {
  const { place } = draw(<Both />);
  const [text, row] = [place.querySelector("p"), place.querySelector("button")];
  text?.style.setProperty("user-select", "text");
  row?.style.setProperty("user-select", "none");
  // A finger is on the words of a row, and only the row itself says that they cannot be selected.
  return { text, row: place.querySelector("span") };
}
const items = () => [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);

/** Asks for a menu there, and answers whether the system's is held back. */
function ask(at: Element | null, how: PointerEventInit): boolean {
  const event = new PointerEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, ...how });
  flushSync(() => {
    at?.dispatchEvent(event);
  });
  return event.defaultPrevented;
}
/** Puts a finger there, which stays. */
function hold(at: Element | null) {
  const event = new Event("touchstart", { bubbles: true, cancelable: true });
  at?.dispatchEvent(Object.assign(event, { touches: [{ clientX: 5, clientY: 5 }] }));
}

it("leaves the menu to the system by a finger on what is read, and with Shift", () => {
  const { text, row } = drawBoth();
  expect(ask(text, { pointerType: "touch" })).toBe(false);
  expect(ask(text, { pointerType: "mouse", shiftKey: true })).toBe(false);
  expect(ask(row, { pointerType: "mouse", shiftKey: true })).toBe(false);
  expect(items()).toEqual([]);
});

it.live("has its own by the right button on what is read", () =>
  Effect.gen(function* () {
    const { text } = drawBoth();
    expect(ask(text, { pointerType: "mouse" })).toBe(true);
    yield* Effect.sync(items).pipe(waitUntil("the menu", (all) => all.length > 0));
    expect(items()).toEqual(["Of the text"]);
  }),
);

it.live("comes by a finger that stays on a row, and not on a text", () =>
  Effect.gen(function* () {
    const { text, row } = drawBoth();
    hold(text);
    hold(row);
    yield* Effect.sync(items).pipe(waitUntil("the menu of the row", (all) => all.includes("Of the row")));
    expect(items()).toEqual(["Of the row"]);
  }),
);
