// @module-tag database
import { CreatedToken } from "@loft/domain/Auth";
import { MethodId, ServiceId } from "@loft/domain/Connection";
import { CredentialName } from "@loft/domain/Keychain";
import type { NewValue } from "@loft/domain/Keychain";
import { OWN_STORE } from "@loft/domain/Credential";
import { ProviderName } from "@loft/domain/Provider";
import { SecretList, ServerKey } from "@loft/domain/Secret";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { beforeAll, expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { automationPlugin } from "@loft/plugin-automation/server/plugin";
import { CLIENT, octoPlugin, PERSONAL_TOKEN, startService } from "./support/fakes/serviceServer.ts";
import { forFile } from "./support/forFile.ts";

const scope = await forFile(Effect.scope);
const octo = await forFile(Scope.provide(startService(), scope));
const machine = await forFile(makeMachine);

const VALUES = {
  secret: "s3cr3t-Vq8Lw2Zr7Kx1",
  password: "p4ssw0rd-Nf6Jb9Td3Hm5",
  access: "acc3ss-Yc4Gs8Pn2Wv6",
  refresh: "r3fresh-Qe7Ma1Uk5Bz9",
  key: "sk-Xh2Dj6Ro8Fl4Ci0",
  header: "h3ader-Tg9Kb3Sw7Ey1",
  hook: "h00k-Lp5Vn1Zq8Au4",
  variable: "sk-var-Mj3Hx7Cd2Oi6",
  client: "cl1ent-Uf6Zk2Pb8Sr3",
  database: "db-Rw9Bt4Gy1Nk7",
} as const;
const LOGIN_NAME = "somebody-by-name";

const server = await forFile(
  machine.start(
    {
      LOFT_OPENAI_API_KEY: VALUES.variable,
      LOFT_DATABASE_URL: `postgres://loft:${VALUES.database}@db.example/loft`,
    },
    { plugins: [octoPlugin(octo.origin), automationPlugin] },
  ),
);
const setup = await forFile(
  server.request("POST /api/auth/setup", {
    body: { secret: server.setupSecret(), password: PASSWORD },
  }),
);
const session = { cookie: cookieOf(setup) };
const loft = await forFile(server.loft(session));

const ask = Effect.fnUntraced(function* (tag: string, headers: Record<string, string> = session) {
  return (yield* server.request("POST /api/rpc", { headers, body: { tag } })).text;
});
const ofAutomations = Effect.fnUntraced(function* (tag: string, payload: unknown) {
  return JSON.parse(
    (yield* server.request("POST /api/plugins/automation/rpc", { headers: session, body: { tag, payload } })).text,
  ).exit.value;
});
const Answer = <S extends Schema.Top>(value: S) =>
  Schema.fromJsonString(Schema.Struct({ exit: Schema.Struct({ value }) }));
const decodeList = Schema.decodeUnknownSync(Answer(SecretList));
const decodeKey = Schema.decodeUnknownSync(Answer(ServerKey));
const decodeToken = Schema.decodeUnknownSync(Schema.fromJsonString(CreatedToken));

/** What must be in no answer beside the values: what is secret, but made by the server. */
const made: Array<string> = [];
/** IDs that are no secret, and are in the answers. */
const ids: Array<string> = [];

const create = (name: string, value: NewValue) =>
  loft["credentials.create"]({
    store: OWN_STORE,
    name: CredentialName.make(name),
    description: `about ${name}`,
    zones: NO_ZONE,
    value,
  });

beforeAll(() =>
  Effect.gen(function* () {
    yield* create("a-secret", { _tag: "Secret", value: VALUES.secret });
    yield* create("a-login", { _tag: "Login", username: LOGIN_NAME, password: VALUES.password });
    yield* create("a-token", {
      _tag: "OAuth",
      accessToken: VALUES.access,
      refreshToken: VALUES.refresh,
      expiresAt: null,
    });
    yield* create("a-key", { _tag: "NewSsh" });
    yield* loft["providers.save"]({
      name: ProviderName.make("gateway"),
      // Nobody listens there.
      baseUrl: "http://127.0.0.1:9",
      protocol: "openai-completions",
      key: { _tag: "New", value: VALUES.key },
      headers: [{ name: "x-team", value: VALUES.header }],
      offersAll: true,
      anyway: true,
    });
    const { id, hook } = yield* ofAutomations("create", {
      projectId: null,
      title: "Deploy",
      prompt: "Look",
      trigger: { _tag: "Request", proof: { _tag: "Token", header: "x-token" }, filters: [] },
      destination: { _tag: "NewProject", environmentIds: [], model: "demo/echo", effort: null },
      isOn: true,
      secret: VALUES.hook,
    });
    ids.push(id);
    made.push(hook?.path.split("/").at(-1) ?? "");
    const [service, address] = [ServiceId.make("octo"), octo.origin];
    ids.push(
      yield* loft["connections.createApp"]({
        name: null,
        service,
        address,
        clientId: CLIENT.id,
        secret: Redacted.make(VALUES.client),
      }),
    );
    yield* loft["connections.connect"]({
      service,
      address,
      method: MethodId.make("token"),
      name: null,
      zones: NO_ZONE,
      again: null,
      value: { _tag: "Token", token: Redacted.make(PERSONAL_TOKEN) },
    });

    const token = yield* server.request("POST /api/auth/tokens", {
      headers: session,
      body: { name: "script", limits: null, days: 30 },
    });
    const created = decodeToken(token.text);
    ids.push(created.token.id);
    made.push(created.secret);
  }),
);

it.live("lists all that is secret, by what it is", () =>
  Effect.gen(function* () {
    const { secrets } = decodeList(yield* ask("secrets.list")).exit.value;
    const byKind = Map.groupBy(secrets, ({ kind }) => kind);
    const named = (kind: (typeof secrets)[number]["kind"]) =>
      (byKind.get(kind) ?? []).map(({ name }) => name).toSorted();
    expect(named("login")).toEqual(["loft/a-login"]);
    expect(named("oauth")).toEqual(["loft/a-token"]);
    expect(named("ssh")).toEqual(["loft/a-key"]);
    // With the sign-in to the service, whose name is of its address.
    expect(named("secret")).toHaveLength(3);
    expect(named("secret")).toEqual(expect.arrayContaining(["loft/a-secret", "loft/gateway-api-key"]));
    expect(named("headers")).toEqual(["Headers of gateway"]);
    expect(named("webhook")).toEqual(["Deploy"]);
    expect(named("oauthClient")).toEqual([`Octo · ${new URL(octo.origin).host}`]);
    expect(named("apiToken")).toEqual(["script"]);
    expect(named("variable")).toEqual(["LOFT_DATABASE_URL", "LOFT_OPENAI_API_KEY"]);
    expect(named("password")).toEqual(["Your password"]);

    // What is changed somewhere else says where.
    const [token] = byKind.get("apiToken") ?? [];
    expect(token?.place?.page).toBe("security");
    expect(token?.expiresAt).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    expect(byKind.get("headers")?.[0]).toMatchObject({
      description: "x-team",
      place: { page: "apis", row: "gateway" },
    });
    expect(byKind.get("webhook")?.[0]?.place?.page).toBe("automations");
  }),
);

it.live("says what the server's key seals, and where its file is", () =>
  Effect.gen(function* () {
    const key = decodeKey(yield* ask("secrets.serverKey")).exit.value;
    expect(key.path).toMatch(/\/secrets\.key$/);
    expect(key).toMatchObject({ file: "same" });
    expect(key.writtenAt).toBeGreaterThan(Date.now() - 600_000);
    const counted = Object.fromEntries(key.seals.map(({ what, count, closed }) => [what, [count, closed]]));
    expect(counted).toMatchObject({
      Credentials: [6, 0],
      "OAuth client secrets": [1, 0],
      "Provider headers": [1, 0],
      "Secrets of automations": [1, 0],
    });
  }),
);

const hashed = Effect.fnUntraced(function* (value: string) {
  return Buffer.from(yield* Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
});

it.live("has no value in any answer, no part of one, and no hash", () =>
  Effect.gen(function* () {
    const given = [yield* ask("secrets.list"), yield* ask("secrets.serverKey"), yield* ask("credentials.list")];
    // The key of a hook is a UUID as they are, and shares a part such as `-4abc-8` with one of them by chance.
    const answers = ids.reduce((text, id) => text.replaceAll(id, "an ID"), given.join("\n"));
    // So that it is known to be looked for in the right text.
    expect(answers).toContain("about a-secret");
    const all = [...Object.values(VALUES), ...made, PERSONAL_TOKEN, PASSWORD];
    const PART = 7;
    for (const [index, value] of all.entries()) {
      const parts = Array.from({ length: value.length - PART + 1 }, (_, from) => value.slice(from, from + PART));
      const digest = yield* hashed(value);
      const told = [...parts, btoa(value), digest.toString("hex"), digest.toString("base64")].filter((part) =>
        answers.includes(part),
      );
      // Not the value itself: it would be in a report.
      expect([index, told.length]).toEqual([index, 0]);
    }
    expect(answers).not.toContain("PRIVATE KEY");
  }),
);

it.live("tells the user name of a login where only a person can ask, and not in the list that programs get", () =>
  Effect.gen(function* () {
    expect(yield* ask("secrets.list")).toContain(LOGIN_NAME);
    expect(yield* ask("credentials.list")).not.toContain(LOGIN_NAME);
  }),
);

it.live("tells a person only, and no API token", () =>
  Effect.gen(function* () {
    const headers = { authorization: `Bearer ${made.at(-1)}` };
    // It may ask for other things.
    expect(yield* ask("zones.list", headers)).toContain('"Success"');
    for (const tag of ["secrets.list", "secrets.serverKey"]) {
      const answer = yield* ask(tag, headers);
      expect(answer).toContain("SessionNeeded");
      expect(answer).not.toContain('"Success"');
    }
  }),
);
