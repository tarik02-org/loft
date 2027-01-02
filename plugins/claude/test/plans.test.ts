import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { LimitSource, UsageLimit } from "@loft/plugin-usage/contract/Limits";
import { Limits, NOTHING_BEFORE } from "@loft/plugin-usage/contract/Limits";
import { Others } from "@loft/plugin/Others";
import { Self } from "@loft/plugin/Self";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import type { HarnessPlace } from "@loft/plugin/server/Harnesses";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { BOAT, EnvironmentsHere } from "@loft/plugin/testing/environmentHere";
import { PluginId } from "@loft/domain/Plugin";
import * as JsonText from "@loft/utils/JsonText";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { EngineFailed } from "@loft/engine/Engine";
import { makePlans } from "../src/server/askingPlans.ts";
import { KIND, makeClaudeCode } from "../src/server/claudeCode.ts";
import { NO_REGISTRY } from "./host.ts";

// How much is left of the plan that somebody has signed in to Claude Code with: `docs/internals/harnesses.md`.

const HOUR = 3_600_000;
const usageOf = (utilization: number) => ({
  rate_limits_available: true,
  rate_limits: { five_hour: { utilization, resets_at: null } },
});
/** A program that answers what it is asked over its input, and knows no model. It writes down that it was started. */
const program = (started: string) => `#!/usr/bin/env node
require("node:fs").appendFileSync(${JsonText.of(started)}, "x");
const answers = {
  initialize: { commands: [], agents: [], output_style: "", available_output_styles: [], models: [], account: {} },
  get_usage: ${JsonText.of(usageOf(40))},
};
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { type, request_id, request } = JSON.parse(line);
  if (type === "control_request") {
    const response = { subtype: "success", request_id, response: answers[request.subtype] ?? {} };
    process.stdout.write(JSON.stringify({ type: "control_response", response }) + "\\n");
  }
});
`;

/** The plugin that shows limits, as far as it is told of any, beside one sign-in. */
const told: Array<readonly [string, ReadonlyArray<UsageLimit>]> = [];
const begun = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "loft-plan-" });
  const [started, file] = [path.join(root, "started"), path.join(root, "claude")];
  yield* fs.writeFileString(started, "");
  yield* fs.writeFileString(file, program(started), { mode: 0o755 });
  const place: HarnessPlace = { environment: BOAT, folder: path.join(root, "account"), program: file };

  const sources: Array<LimitSource> = [];
  told.length = 0;
  const limits = Limits.of({
    add: (source) => Effect.sync(() => void sources.push(source)),
    told: (provider, all) => Effect.sync(() => void told.push([provider, all])),
  });
  const { plans, telling } = yield* makePlans();
  const others = Others.of({
    // SAFETY: nothing else is followed here.
    follow: (_tag, follower) => follower(limits as never),
  });
  yield* Layer.build(telling(yield* makeClaudeCode(NO_REGISTRY))).pipe(
    Effect.provideService(Others, others),
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(Self, { id: PluginId.make("claude"), name: "Claude Agent", tell: () => Effect.void }),
        Layer.mock(Harnesses, {
          there: Effect.succeed([
            { ...place, name: "boat", kind: KIND, models: [] },
            { ...place, name: "laid-up", kind: KIND, models: [] },
          ]),
        }),
        Layer.mock(TurnedOff, { has: (row) => Effect.succeed(row === "laid-up") }),
      ),
    ),
  );
  const source = yield* Effect.fromNullishOr(sources[0]);
  return { plans, source, starts: Effect.map(fs.readFileString(started), ({ length }) => length) };
});
const Here = Layer.merge(Layer.provideMerge(EnvironmentsHere, NodeServices.layer), FetchHttpClient.layer);
const usedIn = (limits: ReadonlyArray<UsageLimit> | undefined) => limits?.map(({ window, used }) => [window, used]);

it.live("starts the program only for who looks at the page, and none for a sign-in that is turned off", () =>
  Effect.gen(function* () {
    const { source, starts } = yield* begun;
    expect(yield* source.providers).toEqual(["boat"]);
    expect(yield* source.ask("boat", false, NOTHING_BEFORE)).toBeUndefined();
    expect(yield* starts).toBe(0);
    expect(usedIn(yield* source.ask("boat", true, NOTHING_BEFORE))).toEqual([[5 * HOUR, 0.4]]);
    expect(yield* starts).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.live("asks a program that runs already, for as long as it does", () =>
  Effect.gen(function* () {
    const { plans, source, starts } = yield* begun;
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* plans.runs("boat", Effect.succeed(usageOf(70)));
        expect(usedIn(yield* source.ask("boat", false, NOTHING_BEFORE))).toEqual([[5 * HOUR, 0.7]]);
        expect(usedIn(yield* source.ask("boat", true, NOTHING_BEFORE))).toEqual([[5 * HOUR, 0.7]]);
      }),
    );
    expect(yield* source.ask("boat", false, NOTHING_BEFORE)).toBeUndefined();
    expect(yield* starts).toBe(0);
    // What goes wrong is no failure, as nobody can do anything about it.
    yield* plans.runs("boat", Effect.fail(new EngineFailed({ operation: "count", cause: "It hangs" })));
    expect(yield* source.ask("boat", false, NOTHING_BEFORE)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.live("tells what programs say by themselves", () =>
  Effect.gen(function* () {
    const { plans } = yield* begun;
    plans.said("boat", { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.3, resetsAt: 1 } } });
    yield* Effect.sync(() => told.length).pipe(waitUntil("the plugin to be told", (count) => count > 0));
    expect(told.map(([provider, all]) => [provider, usedIn(all)])).toEqual([["boat", [[5 * HOUR, 0.3]]]]);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);
