import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { CopyButton } from "@loft/ui/parts";
import { Tips } from "@loft/ui/Tip";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

/** Presses the button on a page where the browser does this with what is copied, and waits for what it says then. */
async function press(clipboard: Pick<Clipboard, "writeText"> | undefined, says: string) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
  const { place } = draw(
    <Tips>
      <CopyButton text="the token" label="Copy the token" />
    </Tips>,
  );
  const button = place.querySelector("button");
  flushSync(() => {
    button?.click();
  });
  return await Effect.runPromise(
    Effect.sync(() => button?.getAttribute("aria-label") ?? "").pipe(
      waitUntil(`the button that says “${says}”`, (label) => label === says),
    ),
  );
}

it("says that something is copied once it is", async () => {
  const copied: Array<string> = [];
  const writeText = (text: string) => Promise.resolve(void copied.push(text));
  expect(await press({ writeText }, "Copied")).toBe("Copied");
  expect(copied).toEqual(["the token"]);
});

const refused = () => Promise.reject(new DOMException("Write permission denied.", "NotAllowedError"));
it("says that nothing was copied where the browser does not let it", async () => {
  expect(await press({ writeText: refused }, "Couldn't copy")).toBe("Couldn't copy");
});

it("copies in the old way where there is no clipboard without TLS, and gives the focus back", async () => {
  const field = document.createElement("input");
  document.body.append(field);
  field.focus();
  const copied: Array<string> = [];
  let isLetDoIt = true;
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: (command: string) => {
      const from = document.activeElement;
      if (command === "copy" && from instanceof HTMLTextAreaElement) {
        copied.push(from.value.slice(from.selectionStart, from.selectionEnd));
      }
      return isLetDoIt;
    },
  });
  expect(await press(undefined, "Copied")).toBe("Copied");
  expect(copied).toEqual(["the token"]);
  expect(document.activeElement).toBe(field);
  expect(document.querySelector("textarea")).toBeNull();
  isLetDoIt = false;
  expect(await press(undefined, "Couldn't copy")).toBe("Couldn't copy");
});
