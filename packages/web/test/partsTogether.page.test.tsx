import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { readLater } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import { startTransition, Suspense, use, useState } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const usePart = readLater(() => Promise.resolve("a gauge"));
const other = Promise.resolve("a table");
const Both = () => `${usePart()} and ${use(other)}`;
function Opened() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        // React stays with what it had begun to draw, and goes on with it once the part is here.
        startTransition(() => {
          setIsOpen(true);
        });
      }}
    >
      {isOpen ? <Both /> : "Nothing yet"}
    </button>
  );
}

it("gives each part to who asked for it, where one component waits for a part and then for something else", async () => {
  const { place } = draw(
    <Suspense>
      <Opened />
    </Suspense>,
  );
  flushSync(() => {
    place.querySelector("button")?.click();
  });
  const said = await Effect.runPromise(
    waitUntil("what was waited for", (text: string) => text !== "Nothing yet")(Effect.sync(() => place.textContent)),
  );
  expect(said).toBe("a gauge and a table");
});
