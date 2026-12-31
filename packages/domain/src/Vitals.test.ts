import { expect, it } from "vite-plus/test";

import { HOUR, isFull, isScarce, memoryText, roomText, vitalsText, withVitals } from "./Vitals.ts";
import type { Vitals } from "./Vitals.ts";

const GB = 1024 ** 3;
const MINUTE = 60_000;
const NIMBUS: Vitals = {
  system: "Ubuntu 26.04",
  startedAt: 0,
  processor: { used: 0.12, threads: 16 },
  load: { one: 1.234, five: 1, fifteen: 0.5 },
  memory: { used: 11.2 * GB, size: 32 * GB },
  disks: [
    { folder: "~", free: 309 * GB, size: 460 * GB },
    { folder: "/srv/work", free: 1.5 * 1024 * GB, size: 4 * 1024 * GB },
  ],
};

it("says amounts in as few digits as tell them apart", () => {
  expect([309.4, 9.96, 4, 0.25, 1536].map((size) => roomText(size * GB))).toEqual([
    "309 GB",
    "10 GB",
    "4 GB",
    "0.3 GB",
    "1.5 TB",
  ]);
  expect(memoryText({ used: 1.5 * GB, size: 8 * GB })).toBe("1.5 of 8 GB");
});

const room = (free: number, size: number) => isScarce({ folder: "~", free: free * GB, size: size * GB });

it("knows what is scarce: a tenth of a disk or 5 GB, and memory of which hardly any is left", () => {
  expect([room(45, 460), room(47, 460), room(4, 20), room(5, 20)]).toEqual([true, false, true, false]);
  expect([0.95, 0.96].map((used) => isFull({ used, size: 1 }))).toEqual([false, true]);
});

it("keeps a point for each minute of the last hour", () => {
  let hour = withVitals([], 0, NIMBUS);
  for (let at = 0; at <= HOUR + 10 * MINUTE; at += MINUTE / 4) {
    hour = withVitals(hour, at, NIMBUS);
  }
  expect(hour).toHaveLength(60);
  expect(hour.at(-1)).toEqual({ at: HOUR + 10 * MINUTE, processor: 0.12, memory: 0.35 });
});

it("tells agents all of it in a line", () => {
  expect(vitalsText(NIMBUS)).toBe(
    "Ubuntu 26.04; processor 12% of 16 threads in use, load 1.2; memory 11 of 32 GB used; disk of ~ 309 GB free of 460 GB; disk of /srv/work 1.5 TB free of 4 TB",
  );
});
