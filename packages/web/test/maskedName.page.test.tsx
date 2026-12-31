import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { MaskedName } from "@loft/ui/MaskedName";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// The name of an account, which others may see on the screen too.

const NAME = "tara@example.com";
const MASKED = "ta••••@ex••••.com";

const drawn = () => {
  let asked = 0;
  const read = Effect.sync(() => {
    asked += 1;
    return NAME;
  });
  const { place } = draw(<MaskedName masked={MASKED} read={read} />);
  const button = place.querySelector("button");
  const comes = (label: string) =>
    Effect.runPromise(
      Effect.sync(() => button?.getAttribute("aria-label") ?? "").pipe(waitUntil(label, (now) => now === label)),
    );
  return { button, comes, times: () => asked };
};

it("is hidden until it is pressed, and asked for only then", async () => {
  const { button, comes, times } = drawn();
  expect([button?.textContent, button?.getAttribute("aria-label"), times()]).toEqual([
    MASKED,
    "Hidden account. Show",
    0,
  ]);
  flushSync(() => button?.click());
  await comes(`${NAME}. Hide`);
  // What was there keeps its room, and nothing beside it moves.
  expect(button?.textContent).toBe(`${MASKED}${NAME}`);
  flushSync(() => button?.click());
  await comes("Hidden account. Show");
  expect([button?.textContent, times()]).toEqual([MASKED, 1]);
});

it("is copied whole from its menu while it is hidden", async () => {
  const copied: Array<string> = [];
  // Safari takes a text that is still to come only so.
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      readText: () => Promise.resolve(""),
      writeText: (text: string) => Promise.resolve(void copied.push(text)),
      write: async ([item]: ReadonlyArray<ClipboardItem>) => {
        copied.push(await ((await item?.getType("text/plain"))?.text() ?? ""));
      },
    },
  });
  const { button } = drawn();
  flushSync(() => {
    button?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  const copy = await Effect.runPromise(
    Effect.sync(() =>
      [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((one) => one.textContent === "Copy"),
    ).pipe(waitUntil("the menu", (found) => found !== undefined)),
  );
  flushSync(() => copy.click());
  await Effect.runPromise(Effect.sync(() => copied.length).pipe(waitUntil("the name", (count) => count > 0)));
  expect(copied).toEqual([NAME]);
  expect(button?.getAttribute("aria-label")).toBe("Hidden account. Show");
});
