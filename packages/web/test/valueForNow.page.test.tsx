import { draw, finishDrawing } from "./draw.ts";

import { useValueForNow } from "#/components/settings/keychain/hidden.ts";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const onOver = vi.fn<() => void>();
beforeEach(() => {
  onOver.mockClear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function Value({ lasts }: { readonly lasts?: number }) {
  const { value, keep } = useValueForNow(onOver);
  return (
    <button
      type="button"
      onClick={() => {
        keep({ value: "harbour-42", ...(lasts === undefined ? {} : { lasts }) });
      }}
    >
      {value ?? "hidden"}
    </button>
  );
}

/** What is on the page after each of these times, in milliseconds, once the value came. */
const seenAfter = (lasts: number | undefined, ...times: ReadonlyArray<number>) => {
  const { place } = draw(<Value {...(lasts === undefined ? {} : { lasts })} />);
  finishDrawing();
  flushSync(() => {
    place.querySelector("button")?.click();
  });
  finishDrawing();
  return times.map((time) => {
    flushSync(() => {
      vi.advanceTimersByTime(time);
    });
    return place.textContent;
  });
};

it("lets go of a value after a minute, and tells who showed it", () => {
  expect(seenAfter(undefined, 0, 59_999, 1)).toEqual(["harbour-42", "harbour-42", "hidden"]);
  expect(onOver).toHaveBeenCalledTimes(1);
});

it("lets go of a code once that is over", () => {
  expect(seenAfter(12_000, 11_999, 1)).toEqual(["harbour-42", "hidden"]);
});
