// @module-tag database
import { modelIdOf } from "@loft/domain/Model";
import { ProviderName } from "@loft/domain/Provider";
import { waitUntil } from "@loft/domain/testing/waiting";
import { usagePlugin } from "@loft/plugin-usage/server/plugin";
import { UsageRpcs } from "@loft/plugin-usage/UsageRpcs";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { KEY, serveModelApis } from "./support/fakes/modelApis.ts";
import { forFile } from "./support/forFile.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { askPlugin } from "./support/loft/openPage.ts";

// What a service says of a plan in the headers of its answers comes to the page of usage.

const machine = await forFile(makeMachine);
const server = await forFile(machine.start({}, { plugins: [usagePlugin] }));
const headers = await forFile(
  Effect.map(
    server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } }),
    (answered) => ({ cookie: cookieOf(answered) }),
  ),
);
const loft = await forFile(server.loft(headers));

const limits = askPlugin(server.host, headers, "usage", UsageRpcs).pipe(
  Effect.flatMap((usage) => usage.limits()),
  Effect.scoped,
);

it.live("has the limits that a provider tells of as its models answer", () =>
  Effect.gen(function* () {
    const apis = yield* serveModelApis;
    apis.models = ["claude-opus-5-6"];
    apis.answerHeaders = {
      "anthropic-ratelimit-unified-5h-utilization": "0.25",
      "anthropic-ratelimit-unified-5h-status": "allowed",
      "anthropic-ratelimit-unified-7d_opus-utilization": "0.92",
    };
    const name = ProviderName.make("stand-in");
    yield* loft["providers.save"]({
      name,
      baseUrl: apis.url,
      protocol: null,
      key: { _tag: "New", value: KEY },
      headers: [],
      offersAll: true,
    });
    expect(yield* limits).toEqual({ heard: [], asked: [] });
    yield* loft["threads.start"]({
      place: { parentId: null, environmentIds: [] },
      model: modelIdOf(name, "claude-opus-5-6"),
      effort: null,
      message: { text: "when is it high at the pier", attachmentIds: [] },
    });
    const { heard } = yield* limits.pipe(waitUntil("the limits", (all) => all.heard.length > 0));
    expect(heard).toMatchObject([
      {
        provider: "stand-in",
        accounts: [
          {
            account: null,
            limits: [
              { pool: null, models: null, window: 18_000_000, used: 0.25 },
              { pool: "Opus", models: ["claude-opus-5-6"], window: 604_800_000, used: 0.92 },
            ],
          },
        ],
      },
    ]);
  }).pipe(Effect.scoped),
);
