import { once } from "@loft/database/once";
import { Asked, Asker } from "@loft/plugin/server/Asker";
import * as Effect from "effect/Effect";

import { AutomationRpcs } from "../AutomationRpcs.ts";
import { Automations } from "./Automations.ts";

/** With who asks: what a script sets up is no word of the person. */
export const Answered = AutomationRpcs.middleware(Asked);

/** What the app is answered, and scripts. */
export const handlers = Answered.toLayer(
  Effect.gen(function* () {
    const store = yield* Automations;
    return Answered.of({
      list: () => store.list,
      create: ({ newId, ...automation }) =>
        Effect.flatMap(Asker, ({ standing }) =>
          once(
            newId,
            (id) => Effect.map(store.list, (all) => all.find((one) => one.id === id)),
            store.create(automation, standing, { newId }),
          ),
        ),
      save: ({ newId, automationId, ...automation }) =>
        Effect.flatMap(Asker, ({ standing }) => store.save(automationId, automation, standing, newId)),
      turn: ({ automationId, isOn }) => store.turn(automationId, isOn),
      remove: ({ automationId }) => store.remove(automationId),
      look: ({ projectId, ...wanted }) => store.count(wanted, projectId),
      runNow: ({ automationId, newId }) => store.runNow(automationId, newId),
      runs: ({ automationId }) => store.runs(automationId),
    });
  }),
);
