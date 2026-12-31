import { openApp } from "./app.ts";

import { offerOf } from "@loft/client/commands/offers";
import { expect, it } from "vite-plus/test";
import { flushSync } from "react-dom";

// The search is not in what is loaded first, and whoever presses its keys goes on typing at once.

const field = () => document.querySelector<HTMLInputElement>("[role=dialog] input[role=combobox]");
const press = (isInDialog: boolean) => {
  flushSync(() => offerOf("search.open", isInDialog)?.run());
};
/** As with the keys of a keyboard: into what has the focus. */
const type = (text: string) => {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLInputElement)) {
    throw new Error("What was typed went elsewhere");
  }
  focused.value += text;
};

it("has what is typed before the search is there go to it, and gives the focus back if it is not wanted any more", async () => {
  const app = await openApp(["tides"]);
  await app.open("tides");
  app.focusMessage();
  const message = document.activeElement;
  press(false);
  expect(document.activeElement).not.toBe(message);
  press(true);
  expect(document.activeElement).toBe(message);

  press(false);
  type("tid");
  await app.until("the words in the search", () => field()?.value === "tid");
  expect(document.activeElement).toBe(field());
  expect(app.written()).toBe("");
  app.key("Escape", { on: field() });
  await app.until("no search", () => field() === null);
  expect(document.activeElement).toBe(message);

  // It has the last words again, and nothing is typed into them twice.
  press(false);
  await app.until("the search", () => document.activeElement === field());
  expect(field()?.value).toBe("tid");
});
