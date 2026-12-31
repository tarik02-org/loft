import { CredentialRef } from "@loft/domain/Credential";
import { NOTHING_KNOWN } from "@loft/domain/Model";
import type { LimitSource, UsageLimit } from "@loft/plugin-usage/contract/Limits";
import { Limits, NOTHING_BEFORE } from "@loft/plugin-usage/contract/Limits";
import { Others } from "@loft/plugin/Others";
import { Self } from "@loft/plugin/Self";
import { Keychain } from "@loft/plugin/server/Keychain";
import { Models } from "@loft/plugin/server/Models";
import { PluginId } from "@loft/domain/Plugin";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { KeyStore } from "../src/server/KeyStore.ts";
import { ManagementLive, Management, rootOf } from "../src/server/Management.ts";
import { limitsWith } from "../src/server/plugin.ts";

// Which limits the accounts behind a CLIProxyAPI have, as its management tells them.

const HOUR = 3_600_000;
const KEY = { provider: "gateway", credential: CredentialRef.make("loft/gateway-management") };
const model = (id: string) => ({
  ...NOTHING_KNOWN,
  id,
  name: id,
  protocol: "anthropic-messages" as const,
  baseUrl: "http://cpa.example:8317",
});
const files = [
  {
    id: "1",
    name: "claude-tara.json",
    provider: "claude",
    email: "tara@example.com",
    quota: {
      observed_at: "2027-01-15T08:00:00Z",
      signals: {
        "Anthropic-Ratelimit-Unified-5h-Utilization": "0.84",
        "Anthropic-Ratelimit-Unified-5h-Reset": "1800003600",
        "Anthropic-Ratelimit-Unified-7d_opus-Utilization": "0.5",
      },
    },
  },
  // The same person has the other plan too.
  {
    id: "2",
    name: "codex-tara.json",
    provider: "codex",
    email: "tara@example.com",
    quota: { signals: { "X-Codex-Primary-Used-Percent": "12", "X-Codex-Primary-Window-Minutes": "300" } },
  },
  { id: "3", name: "claude-new.json", provider: "claude", quota: { signals: {} } },
  { id: "4", name: "claude-off.json", provider: "claude", disabled: true },
  { id: "5", name: "gemini-key.json", provider: "gemini" },
  { odd: true },
];

/** What is answered at each path; nothing is there otherwise. */
type Answers = Readonly<Record<string, readonly [status: number, body: unknown]>>;
const asked: Array<{ readonly url: string; readonly key: string | undefined; readonly method: string }> = [];
const around = (answers: Answers) => {
  asked.length = 0;
  return Layer.mergeAll(
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request, url) =>
        Effect.sync(() => {
          asked.push({ url: url.href, key: request.headers["authorization"], method: request.method });
          const [status, body] = answers[url.pathname] ?? [404, { error: "not found" }];
          return HttpClientResponse.fromWeb(request, new Response(JSON.stringify(body), { status }));
        }),
      ),
    ),
    Layer.mock(Keychain, {
      read: () => Effect.succeed({ token: Redacted.make("the key"), username: null, connection: null }),
    }),
    Layer.mock(Models, {
      providers: Effect.succeed([
        {
          name: "gateway",
          key: null,
          headers: {},
          models: ["claude-opus-5-6", "claude-sonnet-5-6", "gpt-6-sol"].map(model),
        },
      ]),
    }),
  );
};
const limitsBy = (answers: Answers) =>
  Effect.flatMap(Management, ({ limits }) => limits(KEY, false, NOTHING_BEFORE)).pipe(
    Effect.provide(Layer.provide(ManagementLive, around(answers))),
  );

it.effect("tells the limits of each account apart, for the models of its plan", () =>
  Effect.gen(function* () {
    const limits = yield* limitsBy({ "/v8/management/credentials": [200, { files }] });
    const claude = ["claude-opus-5-6", "claude-sonnet-5-6"];
    const heardAt = Date.UTC(2027, 0, 15, 8);
    expect(limits).toEqual([
      {
        account: "tara@example.com",
        pool: "Claude",
        models: claude,
        window: 5 * HOUR,
        used: 0.84,
        until: 1_800_003_600_000,
        isReached: false,
        heardAt,
      },
      {
        account: "tara@example.com",
        pool: "Opus",
        models: ["claude-opus-5-6"],
        window: 168 * HOUR,
        used: 0.5,
        until: null,
        isReached: false,
        heardAt,
      },
      {
        account: "tara@example.com",
        pool: "ChatGPT",
        models: ["gpt-6-sol"],
        window: 5 * HOUR,
        used: 0.12,
        until: null,
        isReached: false,
      },
      // Nothing was heard of it yet, which is not the same as nothing used.
      {
        account: "claude-new",
        pool: "Claude",
        models: claude,
        window: null,
        used: null,
        until: null,
        isReached: false,
      },
    ] satisfies ReadonlyArray<UsageLimit>);
    expect(asked).toEqual([
      { url: "http://cpa.example:8317/v8/management/credentials", key: "Bearer the key", method: "GET" },
    ]);
  }),
);

it.effect("asks an older version by its own path", () =>
  Effect.gen(function* () {
    const limits = yield* limitsBy({ "/v0/management/auth-files": [200, { files }] });
    expect(limits).toHaveLength(4);
    expect(asked.map(({ url }) => new URL(url).pathname)).toEqual([
      "/v8/management/credentials",
      "/v0/management/auth-files",
    ]);
  }),
);

it.effect("says why it cannot be asked", () =>
  Effect.gen(function* () {
    const at = "/v8/management/credentials";
    const why = (status: number, error: string) => Effect.flip(limitsBy({ [at]: [status, { error }] }));
    expect(yield* why(401, "invalid management key")).toMatchObject({
      isRefused: true,
      detail: "CLIProxyAPI didn't accept the key",
    });
    expect((yield* why(403, "remote management disabled")).detail).toContain("Allow remote management");
    expect((yield* why(403, "IP banned due to too many failed attempts.")).detail).toContain("half an hour");
    expect(yield* why(502, "")).toMatchObject({ isRefused: false });
    expect(yield* Effect.flip(limitsBy({}))).toMatchObject({
      isRefused: false,
      detail: expect.stringContaining("7.2.142"),
    });
    expect((yield* Effect.flip(limitsBy({ [at]: [200, "<html>"] }))).detail).toContain("no management");
  }),
);

it("finds the management beside the paths of the protocols", () => {
  const addresses = ["http://cpa:8317", "http://cpa:8317/v1", "http://cpa:8317/v1beta/", "https://a.example/cpa/v1"];
  expect(addresses.map(rootOf)).toEqual([
    "http://cpa:8317",
    "http://cpa:8317",
    "http://cpa:8317",
    "https://a.example/cpa",
  ]);
});

it.effect("does not try a key again that was refused, as that would lock Loft out", () =>
  Effect.gen(function* () {
    const sources: Array<LimitSource> = [];
    const limits = Limits.of({
      add: (source) => Effect.sync(() => void sources.push(source)),
      told: () => Effect.void,
    });
    let credential = KEY.credential;
    yield* Layer.build(limitsWith(new Map())).pipe(
      // SAFETY: nothing else is followed here.
      Effect.provideService(Others, { follow: (_tag, follower) => follower(limits as never) }),
      Effect.provideService(Self, { id: PluginId.make("cpa"), name: "CLIProxyAPI", tell: () => Effect.void }),
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(KeyStore, { all: Effect.sync(() => [{ ...KEY, credential }]) }),
          Layer.provide(ManagementLive, around({ "/v8/management/credentials": [401, {}] })),
        ),
      ),
    );
    const source = yield* Effect.fromNullishOr(sources[0]);
    expect(yield* source.providers).toEqual(["gateway"]);
    expect(yield* source.ask("gateway", false, NOTHING_BEFORE)).toBeUndefined();
    expect(yield* source.ask("gateway", true, NOTHING_BEFORE)).toBeUndefined();
    expect(asked).toHaveLength(1);
    // Another one is tried.
    credential = CredentialRef.make("loft/another");
    yield* source.ask("gateway", true, NOTHING_BEFORE);
    expect(asked).toHaveLength(2);
  }).pipe(Effect.scoped),
);
