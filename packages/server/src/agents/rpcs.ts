import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { mustBeThere } from "@loft/database/statements";
import { once } from "@loft/database/once";
import { AgentRpcs } from "@loft/domain/AgentRpcs";
import type { AgentId } from "@loft/domain/AgentId";
import { NotFound } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { Threads } from "../threads/Threads.ts";
import { AgentStore } from "./AgentStore.ts";

export const agentRpcs = AgentRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* AgentStore;
    const threads = yield* Threads;
    const transaction = flow(yield* makeAtomically(), orDieAway);
    const there = (id: AgentId) => Effect.flatMap(ask(store.get(id)), mustBeThere("agent"));
    return AgentRpcs.of({
      "agents.list": () => ask(store.list),
      "agents.create": ({ newId, ...agent }) =>
        once(
          newId,
          (id) => Effect.map(ask(store.list), (all) => all.find((one) => one.id === id)),
          Effect.flatMap(store.add(agent, newId), there),
        ),
      "agents.update": ({ agentId, ...agent }) =>
        transaction(
          Effect.gen(function* () {
            if (!(yield* store.change(agentId, agent))) {
              return yield* new NotFound({ entity: "Agent", id: agentId });
            }
            yield* threads.holdLevels({ _tag: "Agent", id: agentId });
            return yield* there(agentId);
          }),
        ),
      "agents.remove": ({ agentId }) => ask(store.remove(agentId)),
    });
  }),
);
