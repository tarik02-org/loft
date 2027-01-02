import * as NodeServices from "@effect/platform-node/NodeServices";
import type { Engine, OpenOptions, SessionSettings } from "@loft/engine/Engine";
import { begin, makeKept as makeKeptAlone, settingsFor } from "@loft/engine/testing/kit";
import type { Kept as KeptAlone } from "@loft/engine/testing/kit";
import type { ModelProvider } from "@loft/plugin/server/Models";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makePlans } from "../src/server/askingPlans.ts";
import { makeClaudeCode } from "../src/server/claudeCode.ts";
import { makeClaudeEngine } from "../src/server/plugin.ts";
import { findProgram } from "../src/testing/hasProgram.ts";
import { makeStandIn, makeWall } from "../src/testing/standIn.ts";
import type { StandIn } from "../src/testing/standIn.ts";
import { makeHarness, NO_REGISTRY } from "./host.ts";
import { MODEL, providerAt, servicesWith } from "./kit.ts";

export class Api extends Context.Service<Api, StandIn>()("test/Api") {}
export class Wall extends Context.Service<Wall, Effect.Success<typeof makeWall>>()("test/Wall") {}
/** What a person has added, which tests may change. */
export class Added extends Context.Service<Added, { providers: ReadonlyArray<ModelProvider> }>()("test/Added") {}

/** A Claude Code that somebody has signed in to. */
export class There extends Context.Service<There, Effect.Success<ReturnType<typeof makeHarness>>>()("test/There") {}

export const ThereLive = Layer.effect(
  There,
  Effect.gen(function* () {
    // Where it is not installed, all that needs it is left out.
    return yield* makeHarness(yield* Effect.orElseSucceed(findProgram, () => "/nowhere"), (yield* Api).url);
  }),
).pipe(Layer.provide(NodeServices.layer));

export const WithProgram = Layer.unwrap(
  Effect.gen(function* () {
    const [added, there] = [yield* Added, yield* There];
    return servicesWith(
      Effect.sync(() => added.providers),
      Effect.succeed([there]),
    );
  }),
).pipe(
  Layer.provideMerge(ThereLive),
  Layer.provideMerge(
    Layer.effect(
      Added,
      Effect.map(Api, ({ url }) => ({ providers: [providerAt(url)] })),
    ),
  ),
  Layer.provideMerge(Layer.effect(Api, makeStandIn())),
  Layer.provideMerge(Layer.effect(Wall, makeWall)),
);

/** Who runs the program here. */
export const APP = "loft/of-the-test";

export const engineOf = Effect.fnUntraced(function* ({
  command,
  mostPrograms = 4,
}: { readonly command?: string; readonly mostPrograms?: number } = {}) {
  const program = command ?? (yield* findProgram);
  return yield* makeClaudeEngine({
    command: Effect.succeed(program),
    claudeCode: yield* makeClaudeCode(NO_REGISTRY),
    plans: (yield* makePlans()).plans,
    mostPrograms,
    wall: (yield* Wall).url,
    app: APP,
  });
});

export const SETTINGS = settingsFor(MODEL);

/** What Loft would keep, with what these tests look at of it. */
export const makeKept = () => {
  const kept = makeKeptAlone();
  const { events, items } = kept;
  return {
    ...kept,
    results: () => items().filter((content) => content._tag === "ToolResult"),
    answers: () => items().flatMap((content) => (content._tag === "Assistant" ? [content.text] : [])),
    ends: () => events.filter((event) => event._tag === "Ended"),
  };
};
export type Kept = ReturnType<typeof makeKept>;

export const newId = (): string => globalThis.crypto.randomUUID();

/** A session until the scope closes, and a way to say something in it. */
export const talk = (
  engine: Engine,
  kept: KeptAlone,
  { settings = {}, ...options }: Partial<OpenOptions> & { readonly settings?: Partial<SessionSettings> } = {},
) => begin(engine, kept, { settings: { ...SETTINGS, ...settings }, ...options });
