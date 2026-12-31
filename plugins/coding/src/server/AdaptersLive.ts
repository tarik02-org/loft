import { People } from "@loft/plugin/server/People";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Adapters } from "../contract/Adapters.ts";
import { Accounts } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";
import { makePeopleSource } from "./people.ts";

/** Takes what plugins know of a kind of host, also of the people there, who are known by the ID of that plugin. */
export const AdaptersLive = Layer.effect(
  Adapters,
  Effect.gen(function* () {
    const forges = yield* Forges;
    const people = yield* People;
    const accounts = Context.make(Accounts, yield* Accounts);
    return {
      add: Effect.fnUntraced(function* (adapter, by) {
        const kind: string = adapter.forge.kind;
        if (kind !== by.id) {
          return yield* Effect.die(
            new Error(`The plugin "${by.id}" has hosts of the kind "${kind}". Both have to have one name.`),
          );
        }
        yield* forges.take(adapter, by);
        if (adapter.people !== undefined) {
          const source = yield* Effect.provideContext(makePeopleSource(adapter.forge, adapter.people), accounts);
          yield* people.add(source, by);
        }
        return undefined;
      }),
    };
  }),
);
