import { Rejected } from "@loft/domain/error";
import type { RenewCost, RenewMachine } from "@loft/domain/Machine";
import { MachineSpec, sizeOf } from "@loft/domain/Template";
import type { Template } from "@loft/domain/Template";
import { templateUpdate } from "@loft/domain/templateUpdate";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import type { MachineKeeper } from "./machineKeeper.ts";
import type { MachineLimits } from "./machineLimits.ts";
import { AFRESH } from "./machinePhase.ts";
import type { StillWaits } from "./machineQueue.ts";
import type { Resizing } from "./resizing.ts";
import { checkRoom } from "./room.ts";

const COSTS: ReadonlyArray<RenewCost> = ["live", "restart", "anew"];
/** Whether nothing was done, as it costs more than it may. */
export const isTooMuch = (cost: RenewCost, may: RenewCost) => COSTS.indexOf(cost) > COSTS.indexOf(may);
/** Without the name of the template, and its zones. */
const specIn = Schema.decodeUnknownSync(MachineSpec);

/** Brings machines to what their templates say by now. */
export const makeRenewing = Effect.fn("makeRenewing")(function* (
  { stir }: MachineKeeper,
  resize: Resizing,
  { checkGrowth }: MachineLimits,
) {
  const records = yield* MachineRecords;
  const providers = yield* EnvironmentProviders;
  const providerOf = ({ provider }: MachineSpec) =>
    Effect.catchTag(
      providers.get(provider),
      "ProviderError",
      ({ detail }) => new Rejected({ reason: { _tag: "Unavailable" }, detail }),
    );

  return Effect.fn("Machines.renewing")(function* (
    record: MachineRecord,
    template: Template,
    { may }: RenewMachine,
    isStill: StillWaits = () => true,
  ): Effect.fn.Return<RenewCost, Rejected> {
    const { id, name, ref } = record;
    const fromTemplate = specIn(template);
    const update = templateUpdate(record, fromTemplate);
    if (update === undefined || record.renewing !== null) {
      return "live";
    }
    const { spec, isAnew } = update;
    // Another one may make it from now on.
    const provider = yield* providerOf(spec);
    yield* checkRoom(provider, sizeOf(spec), sizeOf(record.spec));
    yield* checkGrowth(record, spec);
    const isMade = ref !== null;
    const cost: RenewCost =
      isAnew && isMade ? "anew" : isMade ? yield* resize(record, provider, { size: sizeOf(spec), may: "ask" }) : "live";
    if (may === "ask" || isTooMuch(cost, may)) {
      return cost;
    }
    if (cost !== "anew" && isMade) {
      yield* resize(record, provider, { size: sizeOf(spec), may: cost });
    }
    const isDone = yield* records.change(id, (now) => {
      if (!isStill(now) || now.wanted === "deleted" || (now.ref !== null) !== isMade) {
        return undefined;
      }
      // What it is by now may be more than was read before.
      const latest = templateUpdate(now, fromTemplate)?.spec ?? now.spec;
      return cost === "anew"
        ? {
            ...AFRESH,
            queued: null,
            wanted: "archived",
            renewing: { spec: latest, fromTemplate, wakes: now.wanted === "hot" },
          }
        : // One that could not be made before may be by this.
          { spec: latest, fromTemplate, queued: null, ...(isMade ? {} : AFRESH) };
    });
    if (!isDone) {
      return yield* new Rejected({
        reason: { _tag: "InUse" },
        detail: `${name} is changing right now. Try again soon`,
      });
    }
    yield* stir;
    return cost;
  });
});
