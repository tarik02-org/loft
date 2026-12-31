import { EngineId } from "@loft/domain/Engine";
import { partsOf } from "@loft/domain/Model";
import type { Engine, SessionSettings } from "@loft/engine/Engine";
import { Engines } from "@loft/plugin/server/Engines";
import { makeHarnessHome } from "@loft/plugin/server/HarnessHome";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Unreached } from "./AcpProgram.ts";
import { openSession } from "./AntigravitySession.ts";
import { makeSessionRows } from "./SessionRows.ts";
import { KIND, makeProgram, PARTS, RELEASE } from "./antigravity.ts";
import { migrations } from "./migrations.ts";
import { makeOpenRun, makeStart } from "./run.ts";
import { tidy } from "./scripts.ts";
import { tellingLimits } from "./tellingLimits.ts";

/** The engine, and the program that people sign in to. */
export const makeAntigravity = Effect.fn("makeAntigravity")(function* () {
  const { there } = yield* Harnesses;
  const home = yield* makeHarnessHome(RELEASE, PARTS);

  const named = (harness: string) =>
    Effect.map(there, (all) => all.find(({ name, kind }) => name === harness && kind === KIND));
  const placed = Effect.fnUntraced(function* (harness: string) {
    const one = yield* named(harness);
    if (one === undefined || one.environment === null) {
      return yield* new Unreached({ reason: `The server of ${harness} no longer exists.` });
    }
    const { environment, folder, program, version, given } = one;
    return { environment, folder, program, version, given };
  });
  const keeperOf = ({ model: { id } }: SessionSettings) => Effect.map(named(partsOf(id).provider), (one) => one?.name);
  const openRun = yield* makeOpenRun({ home, placed });
  // Not all that there is: a session is to close with the scope of who opens it, and not with the plugin's.
  const services = Context.make(SqlClient.SqlClient, yield* SqlClient.SqlClient);

  const engine: Engine = {
    // The same as that of the plugin: Loft offers the models of its accounts on this one.
    id: EngineId.make("antigravity"),
    name: "Antigravity",
    can: { steer: true, goOn: false },
    protocols: [],
    options: Schema.Struct({}),
    models: Effect.succeed([]),
    open: (options) => openSession({ ...options, keeperOf, openRun }).pipe(Effect.provideContext(services)),
    forget: Effect.fnUntraced(function* (native) {
      const rows = yield* makeSessionRows(native);
      const session = yield* rows.find;
      const [harness, conversation] = [session?.harness, session?.there];
      if (typeof harness === "string" && typeof conversation === "string") {
        yield* Effect.gen(function* () {
          const place = yield* placed(harness);
          const { folder } = yield* home.ready(place);
          yield* home.printed(place, tidy(folder, native, conversation));
        }).pipe(Effect.ignore({ log: "Info", message: "Antigravity keeps a session that Loft has forgotten" }));
      }
      yield* rows.forget;
    }, Effect.provideContext(services)),
  };
  return { engine, program: makeProgram({ home, start: yield* makeStart(home) }), limits: tellingLimits(home) };
});

/** Runs agents in an Antigravity that somebody has signed in to, by its own ACP. */
export const antigravityPlugin = ServerPlugin.make({
  id: "antigravity",
  name: "Antigravity",
  description: "Runs agents in Google Antigravity, signed in with your account, on your own server.",
  tables: { migrations },
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const { engine, program, limits } = yield* makeAntigravity();
      yield* Engines.put(engine);
      yield* Harnesses.put(program);
      yield* Layer.build(limits);
    }),
  ),
});

export default antigravityPlugin;
