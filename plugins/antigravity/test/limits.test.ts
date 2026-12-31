import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { PluginId } from "@loft/domain/Plugin";
import type { LimitSource } from "@loft/plugin-usage/contract/Limits";
import { Limits, NOTHING_BEFORE } from "@loft/plugin-usage/contract/Limits";
import { Others } from "@loft/plugin/Others";
import { Self } from "@loft/plugin/Self";
import { makeHarnessHome } from "@loft/plugin/server/HarnessHome";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { BOAT, EnvironmentsHere } from "@loft/plugin/testing/environmentHere";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { KIND, PARTS, RELEASE } from "../src/server/antigravity.ts";
import { tellingLimits } from "../src/server/tellingLimits.ts";

// How much is left of the plan that somebody has signed in to Antigravity with: `docs/internals/harnesses.md`.

/** Knows its usage alone, for whoever has signed in in its home. It writes down each time that it was started. */
const PROGRAM = `#!/bin/sh
echo "$*" >> "$(dirname "$0")/started"
if [ ! -f "$HOME/signed-in" ]; then
  echo "Please sign in to view account usage" >&2
  exit 1
fi
cat <<'END'
{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[
  {"id":"gemini-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.25}
]}]}}}
END
`;

const begun = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "loft-plan-" });
  const program = path.join(root, "antigravity");
  yield* fs.writeFileString(program, PROGRAM, { mode: 0o755 });
  yield* fs.makeDirectory(path.join(root, "boat", "home"), { recursive: true });
  yield* fs.writeFileString(path.join(root, "boat", "home", "signed-in"), "");

  const sources: Array<LimitSource> = [];
  const limits = Limits.of({
    add: (source) => Effect.sync(() => void sources.push(source)),
    told: () => Effect.void,
  });
  const others = Others.of({
    // SAFETY: nothing else is followed here.
    follow: (_tag, follower) => follower(limits as never),
  });
  const harness = (name: string) => ({
    name,
    kind: KIND,
    environment: BOAT,
    folder: path.join(root, name),
    program,
    models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon", efforts: [] }],
  });
  yield* Layer.build(tellingLimits(yield* makeHarnessHome(RELEASE, PARTS))).pipe(
    Effect.provideService(Others, others),
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(Self, { id: PluginId.make("antigravity"), name: "Antigravity", tell: () => Effect.void }),
        Layer.mock(Harnesses, {
          there: Effect.succeed([
            harness("boat"),
            harness("signed-out"),
            harness("laid-up"),
            { ...harness("sunk"), environment: null },
          ]),
        }),
        Layer.mock(TurnedOff, { has: (row) => Effect.succeed(row === "laid-up") }),
      ),
    ),
  );
  const started = fs.readFileString(path.join(root, "started")).pipe(
    Effect.map((text) => text.trim().split("\n")),
    Effect.orElseSucceed(() => []),
  );
  return { source: yield* Effect.fromNullishOr(sources[0]), started };
});
const Here = Layer.merge(Layer.provideMerge(EnvironmentsHere, NodeServices.layer), FetchHttpClient.layer);

it.live("starts the program only for who looks at the page", () =>
  Effect.gen(function* () {
    const { source, started } = yield* begun;
    expect(yield* source.ask("boat", false, NOTHING_BEFORE)).toBeUndefined();
    expect(yield* started).toEqual([]);
    expect(yield* source.ask("boat", true, NOTHING_BEFORE)).toMatchObject([
      { pool: "Gemini", models: ["gemini-4-neon"], used: 0.75, until: null },
    ]);
    expect(yield* started).toEqual(["usage --json"]);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.live("says nothing of an account that is signed out, turned off or without a server, which is no failure", () =>
  Effect.gen(function* () {
    const { source, started } = yield* begun;
    expect(yield* source.providers).toEqual(["boat", "signed-out"]);
    expect(yield* source.ask("signed-out", true, NOTHING_BEFORE)).toBeUndefined();
    expect(yield* started).toEqual(["usage --json"]);
    expect(yield* source.ask("laid-up", true, NOTHING_BEFORE)).toBeUndefined();
    expect(yield* source.ask("sunk", true, NOTHING_BEFORE)).toBeUndefined();
    expect(yield* started).toEqual(["usage --json"]);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);
