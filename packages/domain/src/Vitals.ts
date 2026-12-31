import * as Schema from "effect/Schema";

// How a system does that agents work on, or that makes environments. Loft Link and Loft Microsandbox say it so too:
// `crates/resident/src/vitals.rs`. The identifiers are the names of its parts in Rust.

const Part = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

export const Disk = Schema.Struct({
  /** The first of the folders that are on it: `~` is the home folder. */
  folder: Schema.String,
  /** In bytes, as `size`. */
  free: Schema.Finite,
  size: Schema.Finite,
}).annotate({ identifier: "Disk" });
export type Disk = typeof Disk.Type;

export const Memory = Schema.Struct({
  /** In bytes, as `size`. */
  used: Schema.Finite,
  size: Schema.Finite,
}).annotate({ identifier: "Memory" });
export type Memory = typeof Memory.Type;

export const Vitals = Schema.Struct({
  /** `Ubuntu 26.04`. */
  system: Schema.String,
  /** In milliseconds since the epoch. */
  startedAt: Schema.NullOr(Schema.Finite),
  processor: Schema.Struct({
    /** Of all of it, from 0 to 1. */
    used: Part,
    threads: Schema.Int,
  }).annotate({ identifier: "Processor" }),
  /** The mean of so many minutes. Windows has none. */
  load: Schema.NullOr(
    Schema.Struct({ one: Schema.Finite, five: Schema.Finite, fifteen: Schema.Finite }).annotate({ identifier: "Load" }),
  ),
  memory: Memory,
  /** Those of the home folder and of the folders that are worked in, each once. */
  disks: Schema.Array(Disk),
}).annotate({ identifier: "Vitals" });
export type Vitals = typeof Vitals.Type;

/** One of the last hour. Both are parts of all there is, from 0 to 1. */
export const VitalsPoint = Schema.Struct({ at: Schema.Finite, processor: Part, memory: Part });
export type VitalsPoint = typeof VitalsPoint.Type;

export const SeenVitals = Schema.Struct({
  /** The ID of an environment, or of what makes environments. */
  of: Schema.String,
  /** In milliseconds since the epoch. */
  at: Schema.Finite,
  vitals: Vitals,
  /** One for each minute in which it was measured, the oldest first. */
  hour: Schema.Array(VitalsPoint),
});
export type SeenVitals = typeof SeenVitals.Type;

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

const partOf = (some: number, all: number): number => (all > 0 ? Math.min(1, Math.max(0, some / all)) : 0);
export const memoryPart = ({ used, size }: Memory): number => partOf(used, size);

/** The hour that ends with these. */
export function withVitals(hour: ReadonlyArray<VitalsPoint>, at: number, vitals: Vitals): ReadonlyArray<VitalsPoint> {
  const minutesSince = (point: VitalsPoint) => Math.floor(at / MINUTE) - Math.floor(point.at / MINUTE);
  const before = hour.filter((point) => minutesSince(point) > 0 && minutesSince(point) < HOUR / MINUTE);
  return [...before, { at, processor: vitals.processor.used, memory: memoryPart(vitals.memory) }];
}

const GB = 1024 ** 3;
const TB = 1024 * GB;

/** Whether there is soon no room on it. */
export const isScarce = ({ free, size }: Disk): boolean => free < 5 * GB || partOf(free, size) < 0.1;
export const isFull = (memory: Memory): boolean => memoryPart(memory) > 0.95;

const amount = (bytes: number, unit: number): string => {
  const size = bytes / unit;
  return size < 10 ? size.toFixed(1).replace(/\.0$/, "") : `${Math.round(size)}`;
};
/** `309 GB`. */
export const roomText = (bytes: number): string => (bytes < TB ? `${amount(bytes, GB)} GB` : `${amount(bytes, TB)} TB`);
/** `11 of 32 GB`. */
export const memoryText = ({ used, size }: Memory): string => `${amount(used, GB)} of ${amount(size, GB)} GB`;
export const percentText = (part: number): string => `${Math.round(part * 100)}%`;

/** For agents, in a line. */
export function vitalsText({ system, processor, load, memory, disks }: Vitals): string {
  return [
    system,
    `processor ${percentText(processor.used)} of ${processor.threads} threads in use${load === null ? "" : `, load ${load.one.toFixed(1)}`}`,
    `memory ${memoryText(memory)} used`,
    ...disks.map(({ folder, free, size }) => `disk of ${folder} ${roomText(free)} free of ${roomText(size)}`),
  ].join("; ");
}
