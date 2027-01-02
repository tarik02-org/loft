import { Rejected } from "@loft/domain/error";
import type { ResizeCost, ResizeMachine } from "@loft/domain/Machine";
import { sizeOf } from "@loft/domain/Template";
import type { MachineSize } from "@loft/domain/Template";
import type { EnvironmentProvider, ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import * as Effect from "effect/Effect";

import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import type { MachineKeeper } from "./machineKeeper.ts";
import type { MachineLimits } from "./machineLimits.ts";
import { checkRoom } from "./room.ts";

const PARTS = ["cpus", "memoryMb", "diskGb"] as const;
const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });
const refused = ({ reason, detail }: ProviderError) =>
  new Rejected({ reason: { _tag: reason === "Refused" ? "Invalid" : "Unavailable" }, detail });

/** With another size. What its template said is noted, if it was not yet: until now that was the same. */
const sized = ({ spec }: MachineRecord, size: Partial<MachineSize>) => ({
  spec: { ...spec, ...size },
});

/** Makes machines larger and smaller. What a provider was told is only written down once it has done it. */
export const makeResizing = Effect.fn("makeResizing")(function* (
  { alone, stir }: MachineKeeper,
  { checkGrowth }: MachineLimits,
) {
  const records = yield* MachineRecords;
  const connections = yield* EnvironmentConnections;

  return Effect.fn("Machines.resizing")(function* (
    record: MachineRecord,
    provider: EnvironmentProvider,
    { size, may }: ResizeMachine,
  ): Effect.fn.Return<ResizeCost, Rejected> {
    const { id, name, ref } = record;
    const before = sizeOf(record.spec);
    const parts = PARTS.filter((part) => size[part] !== before[part]);
    if (parts.length === 0) {
      return "live";
    }
    const change: Partial<MachineSize> = Object.fromEntries(parts.map((part) => [part, size[part]]));
    const { can, resize } = provider;
    if (resize === undefined || parts.some((part) => can.resize?.includes(part) !== true)) {
      return yield* invalid(`${provider.name} can't change that`);
    }
    yield* checkRoom(provider, change, before);
    yield* checkGrowth(record, { ...record.spec, ...change });
    if (ref === null) {
      // It is made with its new size, once somebody needs it.
      const isDone =
        may === "ask" || (yield* records.change(id, (now) => (now.ref === null ? sized(now, change) : undefined)));
      return isDone ? "live" : yield* new Rejected({ reason: { _tag: "InUse" }, detail: `${name} is being created` });
    }
    if (size.diskGb < before.diskGb) {
      return yield* invalid(`A disk can't be made smaller, and this one has ${before.diskGb} GB`);
    }
    const cost = yield* Effect.catchTag(resize(ref, change, "ask"), "ProviderError", refused);
    if (may === "ask" || (cost === "restart" && may === "live")) {
      return cost;
    }
    const done = yield* alone(
      id,
      Effect.fnUntraced(function* ({ state }) {
        const isEnding = cost === "restart" && state === "hot";
        if (isEnding) {
          // Whoever comes meanwhile waits until it was started again, which is done also if this server ends now.
          yield* records.change(id, () => ({ leaving: "stopping" }));
          yield* connections.forget(id);
        }
        const paid = yield* Effect.catchTag(resize(ref, change, may), "ProviderError", refused);
        yield* records.change(id, (now) => ({
          ...sized(now, change),
          ...(isEnding ? { leaving: null, lastActiveAt: "now" as const } : {}),
          ...(paid === "restart" ? { keepsPrograms: false } : {}),
        }));
        return paid;
      }),
    ).pipe(Effect.ensuring(stir));
    return (
      done ??
      (yield* new Rejected({ reason: { _tag: "InUse" }, detail: `${name} is changing right now. Try again soon` }))
    );
  });
});
export type Resizing = Effect.Success<ReturnType<typeof makeResizing>>;
