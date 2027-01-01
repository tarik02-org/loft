import { draw } from "./draw.ts";
import { TerminalKeys } from "../src/components/phone/TerminalKeys.tsx";
import { afterEach, assert, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  vi.useRealTimers();
});

it("repeats a held arrow only until release and does not send its last click again", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "performance"] });
  const keys: Array<string> = [];
  const view = draw(
    <TerminalKeys isCtrlHeld={false} onCtrl={() => undefined} entries={() => []} onPress={(key) => keys.push(key)} />,
  );
  const up = view.place.querySelector<HTMLButtonElement>('[aria-label="Up"]');
  assert.isNotNull(up);

  up.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await vi.advanceTimersByTimeAsync(399);
  expect(keys).toEqual([]);
  await vi.advanceTimersByTimeAsync(61);
  expect(keys).toEqual(["ArrowUp", "ArrowUp"]);

  up.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  up.click();
  await vi.advanceTimersByTimeAsync(400);
  expect(keys).toHaveLength(2);

  up.click();
  expect(keys).toHaveLength(3);
  up.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  view.leave();
  await vi.advanceTimersByTimeAsync(500);
  expect(keys).toHaveLength(3);
});
