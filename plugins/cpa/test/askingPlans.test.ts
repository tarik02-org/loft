import { CredentialRef } from "@loft/domain/Credential";
import { NOTHING_KNOWN } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { UsageLimit } from "@loft/plugin-usage/contract/Limits";
import { Keychain } from "@loft/plugin/server/Keychain";
import { Models } from "@loft/plugin/server/Models";
import * as JsonText from "@loft/utils/JsonText";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { Management, ManagementLive } from "../src/server/Management.ts";

// How the accounts behind a CLIProxyAPI are asked for their limits of now, by a made-up one that asks their makers.

const [MINUTE, HOUR] = [60_000, 3_600_000];
const NOW = Date.UTC(2027, 0, 15, 12);
const DAY_AGO = NOW - 24 * HOUR;
const RESETS = 1_800_100_000;
const KEY = { provider: "gateway", credential: CredentialRef.make("loft/gateway-management") };
const CLAUDE = "https://api.anthropic.com/api/oauth/usage";
const CHATGPT = "https://chatgpt.com/backend-api/wham/usage";

const model = (id: string) => ({
  ...NOTHING_KNOWN,
  id,
  name: id,
  protocol: "anthropic-messages" as const,
  baseUrl: "http://cpa.example:8317",
});

/** One that a request went through a day ago. */
const claude = (name: string, used = "0.84") => ({
  auth_index: `index-${name}`,
  name: `claude-${name}.json`,
  provider: "claude",
  email: `${name}@example.com`,
  quota: {
    observed_at: "2027-01-14T12:00:00Z",
    signals: {
      "Anthropic-Ratelimit-Unified-5h-Utilization": used,
      "Anthropic-Ratelimit-Unified-7d_opus-Utilization": "0.5",
    },
  },
});
const codex = {
  auth_index: "index-codex",
  name: "codex-tara.json",
  provider: "codex",
  email: "tara@example.com",
  id_token: { chatgpt_account_id: "account-1", plan_type: "pro" },
  quota: {
    observed_at: "2027-01-14T12:00:00Z",
    signals: {
      "X-Codex-Primary-Used-Percent": "12",
      "X-Codex-Primary-Window-Minutes": "10080",
      "X-Codex-Bengalfox-Primary-Used-Percent": "90",
      "X-Codex-Bengalfox-Primary-Window-Minutes": "300",
      "X-Codex-Bengalfox-Limit-Name": "GPT-6-Spark",
    },
  },
};

const claudeSays = (used: number) => ({
  five_hour: { utilization: used, resets_at: "2027-01-16T11:46:40.123456+00:00" },
  seven_day: { utilization: 100, resets_at: null },
  seven_day_opus: { utilization: 0, resets_at: null },
  seven_day_sonnet: null,
  // Money, and what nobody can name.
  seven_day_cowork: { utilization: 3, resets_at: null },
  iguana_necktie: { utilization: 4, resets_at: null, limit_dollars: 50 },
  extra_usage: { is_enabled: true, utilization: 5 },
  limits: [
    { kind: "session", percent: used },
    { kind: "weekly_scoped", percent: 7, resets_at: null, scope: { model: { display_name: "Fable" } } },
    { kind: "weekly_scoped", percent: 99, resets_at: null, scope: { model: { display_name: "Opus" } } },
    { kind: "weekly_scoped", percent: null, scope: { model: { display_name: "Haiku" } } },
    "odd",
  ],
});
const chatGptSays = {
  email: "tara@example.com",
  plan_type: "pro",
  rate_limit: {
    allowed: true,
    limit_reached: false,
    primary_window: { used_percent: 30, limit_window_seconds: 18_000, reset_after_seconds: 60, reset_at: RESETS },
    secondary_window: { used_percent: 13, limit_window_seconds: 604_800, reset_at: RESETS },
  },
  additional_rate_limits: [
    {
      limit_name: "GPT-6-Spark",
      metered_feature: "codex_bengalfox",
      rate_limit: { primary_window: { used_percent: 91, limit_window_seconds: 18_000 }, secondary_window: null },
    },
    { odd: true },
  ],
  credits: { balance: "10" },
};

interface Called {
  readonly auth_index: string;
  readonly method: string;
  readonly url: string;
  readonly header: Readonly<Record<string, string>>;
}
/** The names and secrets that may be in what goes wrong. */
const LEAK = "mira@example.com sk-secret";
type Said = readonly [status: number, body: unknown, headers?: Readonly<Record<string, string>>];
const decodeCalled = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      auth_index: Schema.String,
      method: Schema.String,
      url: Schema.String,
      header: Schema.Record(Schema.String, Schema.String),
    }),
  ),
);

/** A CLIProxyAPI with these accounts. What a maker answers for one is in `says`, and may never come. */
const makeCpa = (files: ReadonlyArray<unknown>, version: "v0" | "v8" = "v8") => {
  const paths =
    version === "v8"
      ? { files: "/v8/management/credentials", call: "/v8/management/requests/api-call" }
      : { files: "/v0/management/auth-files", call: "/v0/management/api-call" };
  const cpa = {
    files,
    called: [] as Array<Called>,
    canCall: true,
    says: (_called: Called): Said | "nothing" | "garbled" | "broken" | "refused" => [500, "down"],
  };
  const answer = (
    request: HttpClientRequest.HttpClientRequest,
    path: string,
  ): Effect.Effect<Response, HttpClientError.HttpClientError> => {
    if (path === paths.files) {
      return Effect.succeed(Response.json({ files: cpa.files }));
    }
    if (path !== paths.call || !cpa.canCall) {
      return Effect.succeed(new Response("404 page not found", { status: 404 }));
    }
    const called = decodeCalled(request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "");
    cpa.called.push(called);
    const said = cpa.says(called);
    if (said === "nothing") {
      return Effect.never;
    }
    if (said === "refused") {
      return Effect.succeed(new Response("", { status: 429, headers: { "Retry-After": "1800" } }));
    }
    if (said === "garbled") {
      return Effect.succeed(Response.json({ status_code: LEAK, body: LEAK }));
    }
    if (said === "broken") {
      const reason = new HttpClientError.TransportError({ request, cause: new Error(LEAK), description: LEAK });
      return Effect.fail(new HttpClientError.HttpClientError({ reason }));
    }
    const [status, content, headers = {}] = said;
    return Effect.succeed(
      Response.json({
        status_code: status,
        header: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, [value]])),
        body: typeof content === "string" ? content : JsonText.of(content),
      }),
    );
  };
  const layer = Layer.provide(
    ManagementLive,
    Layer.mergeAll(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request, url) =>
          Effect.map(answer(request, url.pathname), (response) => HttpClientResponse.fromWeb(request, response)),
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
            models: ["claude-opus-5-6", "claude-sonnet-5-6", "gpt-6-sol", "gpt-6-spark"].map(model),
          },
        ]),
      }),
    ),
  );
  return { cpa, layer };
};

/** As a person who presses Check, with what was known before. */
const check = (limits: ReadonlyArray<UsageLimit> = []) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    return yield* (yield* Management).limits(KEY, true, { limits, oldBefore: now - MINUTE });
  });
const open = (limits: ReadonlyArray<UsageLimit>) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    return yield* (yield* Management).limits(KEY, true, { limits, oldBefore: now - 5 * MINUTE });
  });
const short = (limits: ReadonlyArray<UsageLimit>) =>
  limits.map(({ account, pool, window, used, heardAt }) => [
    account?.split("@")[0],
    pool,
    window === null ? null : window / HOUR,
    used,
    heardAt,
  ]);
const problemsOf = (limits: ReadonlyArray<UsageLimit>, name: string) => [
  ...new Set(limits.filter(({ account }) => account?.startsWith(name)).map(({ problem }) => problem)),
];

it.effect("asks for the limits of now, which have the names that those of headers have", () => {
  const { cpa, layer } = makeCpa([claude("mira"), codex]);
  cpa.says = ({ url }) => [200, url === CLAUDE ? claudeSays(7) : chatGptSays];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const limits = yield* check();
    const until = RESETS * 1000;
    const of = { isReached: false, heardAt: NOW };
    const mira = { ...of, account: "mira@example.com", until: null };
    const tara = { ...of, account: "tara@example.com", until };
    const all = ["claude-opus-5-6", "claude-sonnet-5-6"];
    const gpt = ["gpt-6-sol", "gpt-6-spark"];
    expect(limits).toEqual([
      { ...mira, pool: "Claude", models: all, window: 5 * HOUR, used: 0.07, until },
      { ...mira, pool: "Claude", models: all, window: 168 * HOUR, used: 1, isReached: true },
      { ...mira, pool: "Opus", models: ["claude-opus-5-6"], window: 168 * HOUR, used: 0 },
      { ...mira, pool: "Fable", models: null, window: 168 * HOUR, used: 0.07 },
      { ...tara, pool: "ChatGPT", models: gpt, window: 5 * HOUR, used: 0.3 },
      { ...tara, pool: "ChatGPT", models: gpt, window: 168 * HOUR, used: 0.13 },
      { ...tara, pool: "GPT-6-Spark", models: ["gpt-6-spark"], window: 5 * HOUR, used: 0.91, until: null },
    ] satisfies ReadonlyArray<UsageLimit>);
    expect(cpa.called).toEqual([
      {
        auth_index: "index-mira",
        method: "GET",
        url: CLAUDE,
        header: expect.objectContaining({ Authorization: "Bearer $TOKEN$", "anthropic-beta": "oauth-2025-04-20" }),
      },
      {
        auth_index: "index-codex",
        method: "GET",
        url: CHATGPT,
        header: expect.objectContaining({ Authorization: "Bearer $TOKEN$", "Chatgpt-Account-Id": "account-1" }),
      },
    ]);
  }).pipe(Effect.provide(layer));
});

it.effect("asks an older version by its own path", () => {
  const { cpa, layer } = makeCpa([claude("mira")], "v0");
  cpa.says = () => [200, { seven_day: { utilization: 20, resets_at: null } }];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    expect(short(yield* check())).toEqual([["mira", "Claude", 168, 0.2, NOW]]);
  }).pipe(Effect.provide(layer));
});

it.effect("asks as the page opens only for what is old, and nobody while only models are shown", () => {
  const { cpa, layer } = makeCpa([claude("mira"), claude("nils")]);
  cpa.says = () => [200, claudeSays(7)];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const { limits } = yield* Management;
    expect(short(yield* limits(KEY, false, { limits: [], oldBefore: NOW }))[0]).toEqual([
      "mira",
      "Claude",
      5,
      0.84,
      DAY_AGO,
    ]);
    expect(cpa.called).toEqual([]);

    const known = yield* open([]);
    expect(cpa.called).toHaveLength(2);
    yield* TestClock.adjust("4 minutes");
    expect(yield* open(known)).toEqual(known);
    expect(cpa.called).toHaveLength(2);
    // The headers of a day ago do not take the place of what is newer.
    expect(yield* limits(KEY, false, { limits: known, oldBefore: NOW })).toEqual(known);

    // One of the two has had an answer meanwhile, which says more of it than what was asked before.
    const since = NOW + 6 * MINUTE;
    const { quota, ...mira } = claude("mira", "0.2");
    cpa.files = [{ ...mira, quota: { ...quota, observed_at: "2027-01-15T12:06:00Z" } }, claude("nils")];
    yield* TestClock.setTime(since);
    const beside = short(yield* limits(KEY, false, { limits: known, oldBefore: NOW }));
    expect(beside.filter(([name]) => name === "mira")).toEqual([
      ["mira", "Claude", 5, 0.2, since],
      ["mira", "Opus", 168, 0.5, since],
      ["mira", "Claude", 168, 1, NOW],
      ["mira", "Fable", 168, 0.07, NOW],
    ]);
    yield* open(known);
    expect(cpa.called).toHaveLength(4);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "keeps what was known of an account that does not answer, and says why where a person can do something",
  () => {
    const { cpa, layer } = makeCpa([claude("mira"), claude("nils"), claude("olga"), claude("tara"), codex]);
    cpa.says = ({ auth_index: index }) =>
      index === "index-mira"
        ? "nothing"
        : index === "index-nils"
          ? [401, { error: { message: "nils@example.com is not signed in" } }]
          : index === "index-olga"
            ? [503, "down"]
            : [200, index === "index-codex" ? chatGptSays : claudeSays(7)];
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const known: ReadonlyArray<UsageLimit> = [
        {
          account: "nils@example.com",
          pool: "Claude",
          models: ["claude-gone"],
          window: 5 * HOUR,
          used: 0.6,
          until: null,
          isReached: false,
          heardAt: NOW - HOUR,
        },
      ];
      const asking = yield* Effect.forkChild(check(known), { startImmediately: true });
      yield* Effect.sync(() => cpa.called.length).pipe(waitUntil("all to be asked", (count) => count === 5));
      yield* TestClock.adjust("10 seconds");
      const limits = yield* Fiber.join(asking);
      expect(short(limits).filter(([, , window]) => window === 5)).toEqual([
        ["mira", "Claude", 5, 0.84, DAY_AGO],
        ["nils", "Claude", 5, 0.6, NOW - HOUR],
        ["olga", "Claude", 5, 0.84, DAY_AGO],
        ["tara", "Claude", 5, 0.07, NOW],
        ["tara", "ChatGPT", 5, 0.3, NOW],
        ["tara", "GPT-6-Spark", 5, 0.91, NOW],
      ]);
      expect(problemsOf(limits, "nils")).toEqual([expect.stringContaining("sign in again")]);
      expect(["mira", "olga", "tara"].flatMap((name) => problemsOf(limits, name))).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "keeps the limits of a plan that does not answer apart from those of the other plan of the same person",
  () => {
    const { cpa, layer } = makeCpa([{ ...claude("tara"), quota: {} }, codex]);
    cpa.says = ({ url }) => [200, url === CLAUDE ? claudeSays(7) : chatGptSays];
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const known = yield* check();
      yield* TestClock.adjust("1 hour");
      cpa.says = ({ url }) => (url === CLAUDE ? [500, ""] : [200, { ...chatGptSays, additional_rate_limits: [] }]);
      expect(short(yield* check(known))).toEqual([
        ["tara", "Claude", 5, 0.07, NOW],
        ["tara", "Claude", 168, 1, NOW],
        ["tara", "Opus", 168, 0, NOW],
        ["tara", "Fable", 168, 0.07, NOW],
        ["tara", "ChatGPT", 5, 0.3, NOW + HOUR],
        ["tara", "ChatGPT", 168, 0.13, NOW + HOUR],
      ]);
    }).pipe(Effect.provide(layer));
  },
);

/** As they are known the next time: those without a time count as heard when they were kept. */
const kept = (limits: ReadonlyArray<UsageLimit>, now: number) =>
  limits.map((limit) => Object.assign({ heardAt: now }, limit));

it.effect.each([
  ["cannot be asked for", false],
  ["an older version cannot ask for", true],
] as const)("has the headers of now of an account that %s, if they have no time", ([, hasIndex]) => {
  const says = (percent: string) => {
    const { auth_index: index, ...file } = codex;
    const signals = { "X-Codex-Primary-Used-Percent": percent, "X-Codex-Primary-Window-Minutes": "300" };
    return { ...file, ...(hasIndex ? { auth_index: index } : {}), quota: { signals } };
  };
  const { cpa, layer } = makeCpa([says("12")]);
  cpa.canCall = false;
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const known = kept(yield* check(), NOW);
    expect(known.map(({ used }) => used)).toEqual([0.12]);
    yield* TestClock.adjust("2 minutes");
    cpa.files = [says("90")];
    expect((yield* check(known)).map(({ used }) => used)).toEqual([0.9]);
  }).pipe(Effect.provide(layer));
});

it.effect("keeps what is newer than the headers where a CLIProxyAPI cannot ask any more", () => {
  const { cpa, layer } = makeCpa([claude("mira")]);
  cpa.says = () => [200, { five_hour: { utilization: 7, resets_at: null } }];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const known = yield* check();
    yield* TestClock.adjust("2 minutes");
    cpa.canCall = false;
    expect(short(yield* check(known))).toEqual([["mira", "Claude", 5, 0.07, NOW]]);
  }).pipe(Effect.provide(layer));
});

const fiveHours = (percent: number) =>
  [200, { rate_limit: { primary_window: { used_percent: percent, limit_window_seconds: 18_000 } } }] as const;
const byAccount = (limits: ReadonlyArray<UsageLimit>) =>
  short(limits)
    .map(([account, , , used, heardAt]) => [account, used, heardAt])
    .toSorted(([one], [other]) => String(one).localeCompare(String(other)));

it.effect.each([
  ["first", false],
  ["last", true],
] as const)("tells two accounts of one address apart, with the one that answers %s", ([, isLast]) => {
  const team = { ...codex, name: "codex-tara-team.json", auth_index: "index-team" };
  const { cpa, layer } = makeCpa(isLast ? [team, codex] : [codex, team]);
  cpa.says = ({ auth_index: index }) => fiveHours(index === "index-team" ? 20 : 40);
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const known = yield* check();
    expect(byAccount(known)).toEqual([
      ["codex-tara", 0.4, NOW],
      ["codex-tara-team", 0.2, NOW],
    ]);
    yield* TestClock.adjust("1 hour");
    cpa.says = ({ auth_index: index }) => (index === "index-team" ? [401, ""] : fiveHours(90));
    expect(byAccount(yield* check(known))).toEqual([
      ["codex-tara", 0.9, NOW + HOUR],
      ["codex-tara-team", 0.2, NOW],
    ]);
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  ["window", { limit_window_seconds: 0.0005 }],
  ["window", { limit_window_seconds: 1e300 }],
  ["end", { limit_window_seconds: 18_000, reset_at: 1e300 }],
  ["end", { limit_window_seconds: 18_000, reset_at: "9".repeat(400) }],
] as const)("takes no %s that cannot be, and has the other accounts all the same", ([, window]) => {
  const { cpa, layer } = makeCpa([codex, claude("mira")]);
  cpa.says = ({ url }) => [
    200,
    url === CLAUDE
      ? { five_hour: { utilization: 7, resets_at: null } }
      : { rate_limit: { primary_window: { used_percent: 50, ...window } } },
  ];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    expect(short(yield* check())).toEqual([
      ["tara", "ChatGPT", 168, 0.12, DAY_AGO],
      ["tara", "GPT-6-Spark", 5, 0.9, DAY_AGO],
      ["mira", "Claude", 5, 0.07, NOW],
    ]);
  }).pipe(Effect.provide(layer));
});

const withReef = (used: number): Said => [
  200,
  {
    rate_limit: fiveHours(used)[1].rate_limit,
    additional_rate_limits: [{ limit_name: "Reef", metered_feature: "reef", ...fiveHours(used)[1] }],
  },
];
const reefIn = (limits: ReadonlyArray<UsageLimit>) =>
  short(limits).flatMap(([, pool, , used, heardAt]) => (pool === "Reef" ? [[used, heardAt]] : []));

it.effect("keeps a limit whose name says nothing of its plan, and the newest where both plans may have it", () => {
  const { cpa, layer } = makeCpa([codex, claude("tara")]);
  cpa.says = ({ url }) => (url === CLAUDE ? [200, claudeSays(7)] : withReef(10));
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const known = yield* check();
    expect(reefIn(known)).toEqual([[0.1, NOW]]);
    yield* TestClock.adjust("1 hour");
    cpa.says = ({ url }) => (url === CLAUDE ? [200, claudeSays(7)] : [500, ""]);
    expect(reefIn(yield* check(known))).toEqual([[0.1, NOW]]);
    cpa.says = ({ url }) => (url === CLAUDE ? [500, ""] : withReef(80));
    expect(reefIn(yield* check(known))).toEqual([[0.8, NOW + HOUR]]);
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  ["a window that there is not", { secondary_window: { used_percent: null, limit_window_seconds: null } }, []],
  ["a limit without a feature", {}, [{ metered_feature: "", limit_name: "GPT-6-Spark" }]],
] as const)("reads an answer of ChatGPT that has %s", ([, more, others]) => {
  const { cpa, layer } = makeCpa([codex]);
  const [status, { rate_limit: limit }] = fiveHours(30);
  cpa.says = () => [
    status,
    {
      rate_limit: { ...limit, ...more },
      additional_rate_limits: others.map((one) => Object.assign({ rate_limit: limit }, one)),
    },
  ];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const plan = ["tara", "ChatGPT", 5, 0.3, NOW];
    expect(short(yield* check())).toEqual([plan, ...others.map(() => ["tara", "GPT-6-Spark", 5, 0.3, NOW])]);
  }).pipe(Effect.provide(layer));
});

it.effect("keeps what was known of an account as the other one of its address is turned off", () => {
  const team = { ...codex, name: "codex-tara-team.json", auth_index: "index-team", quota: {} };
  const { cpa, layer } = makeCpa([{ ...codex, quota: {} }, team]);
  cpa.says = () => [...fiveHours(40)];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const known = yield* check();
    yield* TestClock.adjust("1 hour");
    cpa.files = [
      { ...codex, quota: {} },
      { ...team, disabled: true },
    ];
    cpa.says = () => [500, ""];
    expect(short(yield* check(known))).toEqual([["tara", "ChatGPT", 5, 0.4, NOW]]);
  }).pipe(Effect.provide(layer));
});

it.effect("asks for a plan that is new at an address of which another plan is known", () => {
  const { cpa, layer } = makeCpa([claude("tara")]);
  cpa.says = ({ url }) => (url === CLAUDE ? [200, claudeSays(7)] : [...fiveHours(30)]);
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const known = yield* check();
    yield* TestClock.adjust("2 minutes");
    cpa.files = [claude("tara"), { ...codex, quota: {} }];
    expect(short(yield* open(known))).toContainEqual(["tara", "ChatGPT", 5, 0.3, NOW + 2 * MINUTE]);
  }).pipe(Effect.provide(layer));
});

it.effect("has the headers of a request since, however new the limits of another plan at its address are", () => {
  const { cpa, layer } = makeCpa([claude("tara"), codex]);
  cpa.says = ({ url }) => (url === CLAUDE ? [200, claudeSays(7)] : withReef(10));
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW - HOUR);
    const before = yield* check();
    const known = before.map((one) => (one.pool === "Reef" ? Object.assign({}, one, { heardAt: NOW }) : one));
    const { quota, ...tara } = claude("tara", "0.2");
    cpa.files = [{ ...tara, quota: { ...quota, observed_at: "2027-01-15T11:30:00Z" } }, codex];
    yield* TestClock.setTime(NOW);
    const { limits } = yield* Management;
    const shown = short(yield* limits(KEY, false, { limits: known, oldBefore: NOW }));
    expect(shown).toContainEqual(["tara", "Claude", 5, 0.2, NOW - 30 * MINUTE]);
  }).pipe(Effect.provide(layer));
});

it.effect("does not take an answer whose windows have no length, as nobody can tell them apart", () => {
  const { cpa, layer } = makeCpa([codex]);
  cpa.says = () => [
    200,
    { rate_limit: { primary_window: { used_percent: 30 }, secondary_window: { used_percent: 90 } } },
  ];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    expect(short(yield* check())).toEqual([
      ["tara", "ChatGPT", 168, 0.12, DAY_AGO],
      ["tara", "GPT-6-Spark", 5, 0.9, DAY_AGO],
    ]);
  }).pipe(Effect.provide(layer));
});

const fable = (percent: number, isActive: boolean) => ({
  kind: "weekly_scoped",
  percent,
  is_active: isActive,
  scope: { model: { display_name: "Fable" } },
});

it.effect("has the active one of two limits of one model", () => {
  const { cpa, layer } = makeCpa([claude("mira")]);
  cpa.says = () => [200, { limits: [fable(12, false), fable(64, true)] }];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    expect(short(yield* check())).toEqual([["mira", "Fable", 168, 0.64, NOW]]);
  }).pipe(Effect.provide(layer));
});

it.effect("waits too where the CLIProxyAPI itself was asked too often", () => {
  const { cpa, layer } = makeCpa([claude("mira")]);
  cpa.says = () => "refused";
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    expect(problemsOf(yield* check(), "mira")).toEqual([expect.stringContaining("CLIProxyAPI was asked too often")]);
    yield* TestClock.adjust("29 minutes");
    yield* check();
    expect(cpa.called).toHaveLength(1);
    yield* TestClock.adjust("1 minute");
    yield* check();
    expect(cpa.called).toHaveLength(2);
  }).pipe(Effect.provide(layer));
});

it.effect("waits as long as it is told to where it has asked too often, whoever presses", () => {
  const { cpa, layer } = makeCpa([claude("mira"), claude("nils")]);
  cpa.says = ({ auth_index: index }) => (index === "index-mira" ? [429, "", { "Retry-After": "1800" }] : [429, ""]);
  const asked = () => cpa.called.splice(0).map(({ auth_index: index }) => index);
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const limits = yield* check();
    expect(short(limits)[0]).toEqual(["mira", "Claude", 5, 0.84, DAY_AGO]);
    expect(problemsOf(limits, "mira")).toEqual([expect.stringContaining("too often")]);
    expect(asked()).toEqual(["index-mira", "index-nils"]);
    yield* TestClock.adjust("2 minutes");
    expect(problemsOf(yield* check(), "mira")).toEqual([expect.stringContaining("too often")]);
    expect(asked()).toEqual([]);
    // Without a word on how long, it is some minutes.
    yield* TestClock.adjust("4 minutes");
    yield* check();
    expect(asked()).toEqual(["index-nils"]);
    cpa.says = () => [200, claudeSays(7)];
    yield* TestClock.adjust("25 minutes");
    expect(problemsOf(yield* check(), "mira")).toEqual([undefined]);
    expect(asked()).toEqual(["index-mira", "index-nils"]);
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  ["no call", null],
  ["no answer of the kind", "<html>"],
  ["nothing in it", {}],
  ["nothing said", { five_hour: { utilization: null, resets_at: null }, seven_day: null }],
  ["an empty text", { five_hour: { utilization: "", resets_at: null } }],
  ["another form", { five_hour: { used: 3 }, seven_day: { utilization: 5, resets_at: null } }],
] as const)("has what the headers said where there is %s", ([, said]) => {
  const { cpa, layer } = makeCpa([claude("mira")]);
  cpa.canCall = said !== null;
  cpa.says = () => [200, said];
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const limits = yield* check();
    expect(short(limits)).toEqual([
      ["mira", "Claude", 5, 0.84, DAY_AGO],
      ["mira", "Opus", 168, 0.5, DAY_AGO],
    ]);
    expect(problemsOf(limits, "mira")).toEqual([undefined]);
  }).pipe(Effect.provide(layer));
});

it.effect("writes no name of an account and nothing of an answer into the log", () => {
  const answers = {
    "index-mira": [403, LEAK],
    "index-nils": [200, { email: LEAK, five_hour: LEAK }],
    "index-olga": "garbled",
    "index-codex": "broken",
  } as const;
  const { cpa, layer } = makeCpa([claude("mira"), claude("nils"), claude("olga"), codex]);
  cpa.says = ({ auth_index: index }) => answers[index as keyof typeof answers];
  const lines: Array<string> = [];
  const logger = Logger.map(Logger.formatSimple, (line) => {
    lines.push(line);
  });
  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    yield* check();
    expect(lines).toHaveLength(4);
    expect(lines.join("\n")).not.toMatch(/example\.com|sk-secret|index-|account-1|the key/);
  }).pipe(Effect.provide(Layer.merge(layer, Logger.layer([logger]))));
});
