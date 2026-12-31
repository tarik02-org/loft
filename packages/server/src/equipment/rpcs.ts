import { ENV, kindOf } from "@loft/domain/Equipment";
import type { InstanceRef } from "@loft/domain/Equipment";
import { EquipmentRpcs } from "@loft/domain/EquipmentRpcs";
import { TurnedOffRpcs } from "@loft/domain/TurnedOffRpcs";
import type { ProjectId } from "@loft/domain/Project";
import { SessionNeeded } from "@loft/domain/Secret";
import { ACCESSES } from "@loft/domain/TurnedOff";
import * as Effect from "effect/Effect";

import { Caller } from "../auth/Auth.ts";
import type { Catalog } from "../catalog/Catalog.ts";
import type { History } from "../history/History.ts";
import { SignedIn } from "../http/SignedIn.ts";
import type { Threads } from "../threads/Threads.ts";
import { notingEnvironments } from "../actions/equipByHand.ts";
import type { Projects } from "../projects/Projects.ts";
import { Equipment } from "./Equipment.ts";
import { TurnedOff } from "./TurnedOff.ts";

export const turnedOffRpcs = TurnedOffRpcs.middleware(SignedIn).toLayer(
  Effect.map(TurnedOff, ({ list, set }) =>
    TurnedOffRpcs.of({
      "turnedOff.list": () => list,
      "turnedOff.set": Effect.fnUntraced(function* ({ isOff, ...row }) {
        // As all that is about signing in: a token must not let another one back in.
        if (row.page === ACCESSES && (yield* Caller).identity?._tag !== "Session") {
          return yield* new SessionNeeded({});
        }
        return yield* set(row, isOff);
      }),
    }),
  ),
);

export const equipmentRpcs = EquipmentRpcs.toLayer(
  Effect.gen(function* () {
    const equipment = yield* Equipment;
    const services = yield* Effect.context<Catalog | History | Threads | Projects>();
    /** What came of environments is noted in the conversations. */
    const noted = <E>(projectId: ProjectId, ref: InstanceRef, change: Effect.Effect<void, E>) =>
      kindOf(ref) === ENV ? Effect.provideContext(notingEnvironments(projectId, change), services) : change;
    return EquipmentRpcs.of({
      "equipment.list": () => equipment.list,
      "equipment.bring": ({ projectId, ref, threadId }) =>
        noted(projectId, ref, equipment.bring(projectId, ref, "person", threadId)),
      "equipment.sendAway": ({ projectId, ref, threadId }) =>
        noted(projectId, ref, equipment.sendAway(projectId, ref, threadId)),
      "equipment.share": ({ projectId, ref, threadId }) =>
        noted(projectId, ref, equipment.share(projectId, ref, threadId)),
      "equipment.rename": ({ ref, name }) => equipment.rename(ref, name),
      "equipment.offer": ({ projectId }) => equipment.offer(projectId),
      "equipment.answerOffer": ({ projectId, ref, keep }) =>
        keep ? equipment.say(projectId, ref, "on") : equipment.decline(projectId, ref),
    });
  }),
);
