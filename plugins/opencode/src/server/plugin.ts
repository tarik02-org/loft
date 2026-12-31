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
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import { makeHostServers, Unreached } from "./HostServers.ts";
import { openSession } from "./OpenCodeSession.ts";
import { makeSessionRows } from "./SessionRows.ts";
import { migrations } from "./migrations.ts";
import { KIND, makeProgram, PARTS, RELEASE } from "./openCode.ts";
import { directoryOf, makeOpenRun } from "./run.ts";
import { tidy } from "./scripts.ts";

/** The engine, and the program that people sign in to. */
export const makeOpenCode = Effect.fn("makeOpenCode")(function* () {
  const { there } = yield* Harnesses;
  const home = yield* makeHarnessHome(RELEASE, PARTS);
  const servers = yield* makeHostServers(home);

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
  const openRun = yield* makeOpenRun({ servers, placed, printed: home.printed });
  // Not all that there is: a session is to close with the scope of who opens it, and not with the plugin's.
  const services = Context.make(SqlClient.SqlClient, yield* SqlClient.SqlClient).pipe(
    Context.add(SecureRandom.SecureRandom, yield* SecureRandom.SecureRandom),
  );

  const engine: Engine = {
    // The same as that of the plugin: Loft offers the models of its accounts on this one.
    id: EngineId.make("opencode"),
    name: "OpenCode",
    can: { steer: true, goOn: false },
    protocols: [],
    options: Schema.Struct({}),
    models: Effect.succeed([]),
    open: (options) => openSession({ ...options, keeperOf, openRun }).pipe(Effect.provideContext(services)),
    forget: Effect.fnUntraced(function* (native) {
      const rows = yield* makeSessionRows(native);
      const session = yield* rows.find;
      if (typeof session?.harness === "string" && session.there !== null) {
        const [harness, session_] = [session.harness, session.there];
        yield* Effect.gen(function* () {
          const { api, folder, place } = yield* servers.of(yield* placed(harness));
          yield* api.remove(session_);
          yield* home.printed(place, tidy(directoryOf(folder, native)));
        }).pipe(
          Effect.scoped,
          Effect.ignore({ log: "Info", message: "OpenCode keeps a session that Loft has forgotten" }),
        );
      }
      yield* rows.forget;
    }, Effect.provideContext(services)),
  };
  return { engine, program: makeProgram({ home, servers }) };
}, Effect.provide(SecureRandom.layerWebCrypto));

/** Runs agents in an OpenCode that somebody has signed in to, by the server that it has for that. */
export const openCodePlugin = ServerPlugin.make({
  id: "opencode",
  name: "OpenCode",
  description: "Runs agents in OpenCode, signed in with your account, on your own server.",
  tables: { migrations },
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const { engine, program } = yield* makeOpenCode();
      yield* Engines.put(engine);
      yield* Harnesses.put(program);
    }),
  ),
});

export default openCodePlugin;
