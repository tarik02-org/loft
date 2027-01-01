import { draw } from "./draw.ts";

import { ElapsedTime } from "@loft/ui/parts";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  vi.useRealTimers();
});

it("shares a second timer until the last elapsed time leaves", () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  const since = Date.now();
  const first = draw(<ElapsedTime since={since} format={String} />);
  const second = draw(<ElapsedTime since={since - 500} format={String} />);
  expect(vi.getTimerCount()).toBe(1);

  flushSync(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(first.place.textContent).toBe("1000");
  expect(second.place.textContent).toBe("1500");

  first.leave();
  flushSync(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(second.place.textContent).toBe("2500");
  second.leave();
  expect(vi.getTimerCount()).toBe(0);

  vi.advanceTimersByTime(5500);
  const next = draw(<ElapsedTime since={since} format={String} />);
  expect(next.place.textContent).toBe("7500");
  next.leave();
});
