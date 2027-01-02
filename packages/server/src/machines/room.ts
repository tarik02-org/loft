import { Rejected } from "@loft/domain/error";
import { marksOf } from "@loft/domain/Room";
import type { MachineSize } from "@loft/domain/Template";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import * as Effect from "effect/Effect";

const refuse = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });
const gigabytes = (memoryMb: number) => `${Number((memoryMb / 1024).toFixed(1))} GB`;

/**
 * Refuses a machine that is larger than a person lets one be there, or than the server is: a provider may take that, and
 * all on it would be slow then. One that has more already may keep it.
 */
export const checkRoom = Effect.fnUntraced(function* (
  { name, most = {}, measure }: EnvironmentProvider,
  { cpus = 0, memoryMb = 0, diskGb = 0 }: Partial<MachineSize>,
  before: Partial<MachineSize> = {},
) {
  const isMore = (part: keyof MachineSize, wanted: number, limit: number) =>
    wanted > limit && wanted > (before[part] ?? 0);
  if (isMore("cpus", cpus, most.cpus ?? Infinity)) {
    return yield* refuse(`${name} allows up to ${most.cpus} CPUs for each sandbox`);
  }
  if (isMore("memoryMb", memoryMb, most.memoryMb ?? Infinity)) {
    return yield* refuse(`${name} allows up to ${gigabytes(most.memoryMb ?? 0)} of memory for each sandbox`);
  }
  if (isMore("diskGb", diskGb, most.diskGb ?? Infinity)) {
    return yield* refuse(`${name} allows disks of up to ${most.diskGb} GB`);
  }
  // Where it cannot say how large it is, it says itself what does not go.
  const vitals = measure === undefined ? undefined : yield* Effect.orElseSucceed(measure, () => undefined);
  const { processor, memory } = vitals ?? {};
  if (processor !== undefined && isMore("cpus", cpus, processor.threads)) {
    return yield* refuse(`${name} has ${processor.threads} CPUs`);
  }
  if (memory !== undefined && isMore("memoryMb", memoryMb, memory.size / 1024 ** 2)) {
    return yield* refuse(`${name} has ${gigabytes(memory.size / 1024 ** 2)} of memory`);
  }
  return undefined;
});

/** How much room a provider has. Nothing where it is not to be kept, or cannot be known. */
export const roomOf = Effect.fnUntraced(function* ({ keepsFree, measure }: EnvironmentProvider) {
  const disks = keepsFree === undefined || measure === undefined ? [] : (yield* measure).disks;
  const sandboxes = disks[0];
  const asleep = disks.at(-1);
  return keepsFree === undefined || sandboxes === undefined || asleep === undefined
    ? undefined
    : {
        free: asleep.free,
        toWake: sandboxes.free,
        isShared: asleep === sandboxes,
        marks: marksOf(keepsFree, asleep.size),
      };
});
