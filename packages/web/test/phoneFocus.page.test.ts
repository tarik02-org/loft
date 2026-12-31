import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";

import { beforeAll, expect, it } from "vite-plus/test";
import { flushSync } from "react-dom";

// Where the keyboard of a phone comes from a touch: into the search, and into all of the page of a new message.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
  app = await openApp(["tides"]);
});

const isWriting = () => document.activeElement?.matches("input, [contenteditable=true]") === true;
const search = () => document.querySelector("[role=dialog] [role=combobox]");
const button = (name: string) => document.querySelector<HTMLElement>(`button[aria-label="${name}"]`);
/** Of a new message. */
const field = () => document.querySelector("[data-start] [contenteditable=true]");
/** All that is around it, up to what has its buttons too. */
const area = () => field()?.closest(".overflow-y-auto:not([contenteditable])");
const press = (element: Element | null | undefined) => {
  flushSync(() => {
    element?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

it("has the focus in a field within the touch that opens the search, and then in the search itself", async () => {
  await app.until("the threads", () => button("Search") !== null);
  button("Search")?.focus();
  press(button("Search"));
  // An iPhone asks for no more than this, and only now.
  expect(isWriting()).toBe(true);
  const first = document.activeElement;
  let from: EventTarget | null = null;
  document.addEventListener("focusin", ({ relatedTarget }) => (from = relatedTarget), { once: true });
  await app.until("the search", () => search() !== null && document.activeElement === search());
  // From one to the other: with nothing to write in between them the keyboard would go.
  expect(from).toBe(first);

  app.key("Escape");
  await app.until("no search", () => search() === null);
  await app.until("the focus where it was", () => document.activeElement === button("Search"));
});

it("has the keyboard go where the search is closed before it has come", async () => {
  press(button("Search"));
  expect(isWriting()).toBe(true);
  // The same key closes it.
  app.key("k", { ctrlKey: true, code: "KeyK" });
  await app.until("nothing to write in", () => !isWriting());
  expect(document.querySelector("[aria-label='Search threads']")).toBeNull();
});

it("goes on behind what is written, wherever a finger touches the page of a new message", async () => {
  await app.touch("New");
  await app.until("the field", () => field() !== null);
  app.leaveField();
  press(area());
  await app.until("the caret", () => document.activeElement === field());
  await app.write("Low tide");
  app.leaveField();

  // What can be pressed there does what it did.
  press(button("Attach"));
  await app.until("what can be attached", () => document.querySelector("[role=dialog]") !== null);
  expect(document.activeElement).not.toBe(field());
  window.history.back();
  await app.until("the page alone", () => document.querySelector("[role=dialog]") === null);

  app.leaveField();
  press(area());
  await app.until("the caret again", () => document.activeElement === field());
  await app.write(" at six");
  expect(field()?.textContent).toBe("Low tide at six");
});
