import { describe, expect, it } from "vite-plus/test";

import { nextPinnedOrder } from "../pages/ProfilePicker.tsx";
import { Server } from "../src/address.ts";

const LOCAL = Server.make("http://localhost:4400");
const HOME = Server.make("https://loft.example.com");
const WORK = Server.make("https://work.loft.example.com");

describe("dragging profiles to pin, reorder, and unpin", () => {
  it("pins an unpinned profile dropped on the empty pin zone", () => {
    expect(nextPinnedOrder([], WORK, "drop:pin")).toEqual([WORK]);
  });

  it("inserts an unpinned profile at the target slot when dropped onto a pinned profile", () => {
    expect(nextPinnedOrder([HOME, WORK], LOCAL, WORK)).toEqual([HOME, LOCAL, WORK]);
  });

  it("treats the Pinned heading as the first slot, including when every profile is pinned", () => {
    expect(nextPinnedOrder([HOME, WORK], LOCAL, "drop:pin")).toEqual([LOCAL, HOME, WORK]);
    expect(nextPinnedOrder([LOCAL, HOME, WORK], WORK, "drop:pin")).toEqual([WORK, LOCAL, HOME]);
  });

  it("appends an incoming server at the bottom of Pinned", () => {
    expect(nextPinnedOrder([HOME, WORK], LOCAL, "drop:end")).toEqual([HOME, WORK, LOCAL]);
    expect(nextPinnedOrder([HOME, WORK], HOME, "drop:end")).toEqual([WORK, HOME]);
    expect(nextPinnedOrder([HOME, WORK], WORK, "drop:end")).toBeUndefined();
  });

  it("reorders pinned profiles in their dragged order", () => {
    expect(nextPinnedOrder([HOME, WORK, LOCAL], LOCAL, HOME)).toEqual([LOCAL, HOME, WORK]);
    expect(nextPinnedOrder([HOME, WORK, LOCAL], HOME, LOCAL)).toEqual([WORK, LOCAL, HOME]);
  });

  it("unpins a pinned profile when dragged into the recent section or over an unpinned profile", () => {
    expect(nextPinnedOrder([HOME, WORK], HOME, "drop:recent")).toEqual([WORK]);
    expect(nextPinnedOrder([HOME, WORK], WORK, LOCAL)).toEqual([HOME]);
  });

  it("returns undefined when nothing changes", () => {
    expect(nextPinnedOrder([HOME], HOME, HOME)).toBeUndefined();
    expect(nextPinnedOrder([HOME], HOME, "drop:pin")).toBeUndefined();
    expect(nextPinnedOrder([HOME], WORK, "drop:recent")).toBeUndefined();
    expect(nextPinnedOrder([HOME], WORK, LOCAL)).toBeUndefined();
  });
});
