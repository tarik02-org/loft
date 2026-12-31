import { saveText } from "@loft/ui/download";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

// Safari asks before it saves a file, and reads it only then: what is gone by that time is not saved, without a word.

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("keeps what is saved for half a minute after the press, and not for good", () => {
  const forgotten = vi.spyOn(URL, "revokeObjectURL");
  saveText("<p>tides</p>", "tides.html", "text/html");
  vi.advanceTimersByTime(30_000);
  expect(forgotten).not.toHaveBeenCalled();
  vi.advanceTimersByTime(600_000);
  expect(forgotten).toHaveBeenCalledOnce();
});
