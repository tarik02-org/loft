// @module-tag database
import { PluginId } from "@loft/domain/Plugin";
import { secretId } from "@loft/domain/Secret";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { BELLS, makeBells, SECRET, signatureOf } from "./support/kits/bells.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

// What is let in and what is said to whom is in `hooks.test.ts`. Here is what Loft does around it: the route, which is
// open to anybody, the keychain, and a plugin that is turned off.

const { plugin, rung } = makeBells();
const machine = await forFile(makeMachine);
const server = await forFile(machine.start({}, { plugins: [plugin], openHooks: new Map([["bell", "bells"]]) }));
const setup = await forFile(
  server.request("POST /api/auth/setup", {
    body: { secret: server.setupSecret(), password: PASSWORD },
  }),
);
const session = { cookie: cookieOf(setup) };
const loft = await forFile(server.loft(session));

const BODY = { tide: "high" };
const NOWHERE = "0a1b2c3d-0000-4000-8000-000000000009";
const ring = (key: string, headers: Record<string, string> = {}, query = "") =>
  server.request(`POST /api/hooks/bell/${key}${query}`, { headers, body: BODY });

it.live("lets anybody in who shows what the address says, and nobody for a session", () =>
  Effect.gen(function* () {
    const signature = { "x-bell-signature": yield* signatureOf(JSON.stringify(BODY)) };
    const answers = [
      yield* ring(BELLS.open.key, { origin: "https://elsewhere.example" }, "?moon=full"),
      yield* ring(BELLS.signed.key, signature),
      yield* ring(BELLS.signed.key, session),
      yield* ring(NOWHERE, session),
    ];
    expect(answers.map(({ status, text }) => [status, text])).toEqual([
      [202, '{"ring":1}'],
      [202, '{"ring":2}'],
      [401, ""],
      [404, ""],
    ]);
    expect(rung[0]).toMatchObject({ query: { moon: "full" }, headers: { origin: "https://elsewhere.example" } });
    expect(new TextDecoder().decode(rung[0]?.body)).toBe(JSON.stringify(BODY));
  }),
);

it.live("has each address in the keychain, with what is wrong with it and without its secret", () =>
  Effect.gen(function* () {
    const { secrets } = yield* loft["secrets.list"]();
    const of = (bell: string) => secrets.find(({ id }) => id === secretId("webhook", bell));
    expect(of("open")).toMatchObject({
      kind: "webhook",
      description: "Its address. Anyone who knows it can run this",
      place: { page: "bells", row: "open" },
      users: [{ kind: "Bell", name: "open" }],
      uses: [{ by: "request", last: 2000 }],
      troubles: [],
    });
    expect(of("closed")?.troubles.map(({ kind }) => kind)).toEqual(["unreadable"]);
    expect(JSON.stringify(secrets)).not.toContain(SECRET);
  }),
);

it.live("is closed once the plugin is off", () =>
  Effect.gen(function* () {
    yield* loft["plugins.turn"]({ id: PluginId.make("bells"), isOn: false });
    expect(yield* ring(BELLS.open.key)).toEqual(yield* ring(NOWHERE));
  }),
);
