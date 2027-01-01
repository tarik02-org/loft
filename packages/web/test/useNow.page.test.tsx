import { draw } from "./draw.ts";

import { ElapsedTime } from "@loft/ui/parts";
import { useCountdown } from "@loft/ui/useNow";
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

function Countdown({ until }: { readonly until: number | undefined }) {
  return <span>{useCountdown(until)}</span>;
}

const advance = (ms: number) => flushSync(() => vi.advanceTimersByTime(ms));

it("uses one timer for deadlines with different second boundaries, even between ordinary ticks", () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const start = Date.now();
  const ordinary = draw(<ElapsedTime since={start} format={String} />);
  advance(710);
  const first = draw(<Countdown until={start + 2210} />);
  const second = draw(<Countdown until={start + 2440} />);

  expect(vi.getTimerCount()).toBe(2);
  expect(first.place.textContent).toBe("2");
  advance(499);
  expect(first.place.textContent).toBe("2");
  advance(1);
  expect(first.place.textContent).toBe("1");
  expect(second.place.textContent).toBe("2");
  advance(230);
  expect(second.place.textContent).toBe("1");

  ordinary.leave();
  advance(770);
  expect(first.place.textContent).toBe("0");
  expect(second.place.textContent).toBe("1");
  advance(230);
  expect(second.place.textContent).toBe("0");
  expect(vi.getTimerCount()).toBe(0);
});

it("moves a deadline, cancels and leaves no timer after unmount", () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const start = Date.now();
  const view = draw(<Countdown until={start - 1} />);
  expect(view.place.textContent).toBe("0");
  expect(vi.getTimerCount()).toBe(0);

  view.redraw(<Countdown until={start + 1800} />);
  advance(250);
  view.redraw(<Countdown until={start + 300} />);
  expect(view.place.textContent).toBe("1");
  advance(50);
  expect(view.place.textContent).toBe("0");
  expect(vi.getTimerCount()).toBe(0);

  view.redraw(<Countdown until={start + 2400} />);
  expect(view.place.textContent).toBe("3");
  view.redraw(<Countdown until={undefined} />);
  expect(view.place.textContent).toBe("0");
  expect(vi.getTimerCount()).toBe(0);

  view.redraw(<Countdown until={start + 4300} />);
  view.leave();
  expect(vi.getTimerCount()).toBe(0);
});
