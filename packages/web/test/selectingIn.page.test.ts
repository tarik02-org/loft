import { expect, it } from "vite-plus/test";

import { keepSelectionsIn, selectAllHere } from "#/dock/selectingIn.ts";

const reaching = () => [...document.querySelectorAll("[data-selecting]")].map(({ id }) => id);
const press = (on: Element, pointerType: string) => {
  on.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType }));
  on.dispatchEvent(new Event("selectstart", { bubbles: true }));
};

/** What the key for all selects, pressed there. */
const all = (on: Element) => {
  document.getSelection()?.removeAllRanges();
  on.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", ctrlKey: true, bubbles: true }));
  return document.getSelection()?.toString().trim();
};

it("has the page reach over the others in which a mouse draws a selection, and only for as long", () => {
  document.body.innerHTML = `
    <div class="dv-render-overlay" id="one"><p>Harbour</p></div>
    <div class="dv-render-overlay" id="other"><p>Files</p></div>
  `;
  keepSelectionsIn(document);
  const [words, others] = document.querySelectorAll("p");
  if (words === undefined || others === undefined) {
    throw new Error("There are no words");
  }
  press(words, "mouse");
  expect(reaching()).toEqual(["one"]);
  others.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "mouse" }));
  expect(reaching()).toEqual([]);
  // Over a page that stays covered nobody could press anything.
  press(words, "touch");
  expect(reaching()).toEqual([]);
});

it("takes the page that was pressed last with the key for all, and without one the conversation in front", () => {
  document.body.innerHTML = `
    <main>
      <div class="dv-render-overlay"><p>notes.txt</p></div>
      <div class="dv-render-overlay"><div data-find-marks data-conversation><p>High water at noon</p></div><p>Reply</p></div>
    </main>
    <input />
  `;
  selectAllHere(document);
  expect(all(document.body)).toBe("High water at noon");
  document.querySelector("p")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  expect(all(document.body)).toBe("notes.txt");
  // A field has the key for itself.
  expect(all(document.querySelector("input") ?? document.body)).toBe("");
});
