// @module-tag database
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const machine = await forFile(makeMachine);
const server = await forFile(machine.start());
const setup = await forFile(
  server.request("POST /api/auth/setup", {
    body: { secret: server.setupSecret(), password: PASSWORD },
  }),
);
const headers = { cookie: cookieOf(setup) };

const asked = Effect.fnUntraced(function* (tag: string, payload: unknown = null) {
  return JSON.parse(
    (yield* server.request("POST /api/plugins/automation/rpc", { headers, body: { tag, payload } })).text,
  ).exit.value;
});
const HOOK = {
  projectId: null,
  title: "Hook",
  prompt: "Look",
  trigger: { _tag: "Request", proof: null, filters: [{ path: "query.kind", values: ["a"], isNot: false }] },
  destination: { _tag: "NewProject", environmentIds: [], model: "demo/echo", effort: null },
  isOn: true,
};
const create = () => asked("create", HOOK);

it.live("runs for whoever has the address, from anywhere, and tells nothing else", () =>
  Effect.gen(function* () {
    const { hook } = yield* create();
    const path = hook?.path ?? "";
    const other = `${path.slice(0, -1)}${path.endsWith("0") ? "1" : "0"}`;
    // No server outside can reach this one, so there is no address to give away.
    expect(hook).toMatchObject({ url: null, hasSecret: false });

    const elsewhere = { origin: "https://github.example" };
    const ran = yield* server.request(`POST ${path}?kind=a`, { headers: elsewhere, body: { a: 1 } });
    expect(ran.status).toBe(202);
    expect(Object.keys(JSON.parse(ran.text)).toSorted()).toEqual(["run", "state"]);

    const statuses = [
      yield* server.request(`POST ${path}?kind=b`, { body: {} }),
      yield* server.request(`POST ${other}?kind=a`, { body: {} }),
      yield* server.request(`GET ${path}?kind=a`),
      yield* server.request(`POST ${path}?kind=a`, { body: { long: "x".repeat(1_100_000) } }),
      // What is behind the session stays there.
      { status: yield* server.statusOf("threads.list", elsewhere) },
    ].map(({ status }) => status);
    expect(statuses).toEqual([204, 404, 404, 413, 403]);

    const [after] = yield* asked("list");
    expect(after?.lastRun).toMatchObject({ state: "Started" });
  }),
);

it.live("keeps in mind that a script made one, which is no person", () =>
  Effect.gen(function* () {
    const token = yield* server.request("POST /api/auth/tokens", {
      headers,
      body: { name: "cron", limits: null, days: null },
    });
    const script = { authorization: `Bearer ${JSON.parse(token.text).secret}` };
    const { id } = JSON.parse(
      (yield* server.request("POST /api/plugins/automation/rpc", {
        headers: script,
        body: { tag: "create", payload: { ...HOOK, title: "By a script" } },
      })).text,
    ).exit.value;
    const made = yield* machine.sql(
      (sql) => sql<{ title: string; by: string | null }>`
      SELECT title, ceiling->0->>'name' AS by FROM plugin_automation.automations ORDER BY title
    `,
    );
    expect(id).toBeDefined();
    expect(made).toEqual([
      { title: "By a script", by: "cron" },
      { title: "Hook", by: null },
    ]);
  }),
);
