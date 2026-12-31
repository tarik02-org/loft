// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { McpServerName } from "@loft/domain/McpServer";
import { Item } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { beforeAll, expect, it } from "@effect/vitest";

import { Site } from "../src/site/Site.ts";
import { makeSite } from "../src/site/SiteLive.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import type { Server } from "./support/loft/apiServer.ts";
import { makeServers } from "./support/fakes/McpServersTest.ts";
import { makeEventTracker } from "./support/fakes/mcpTracker.ts";
import { freePort } from "./support/localServer.ts";
import { forFile } from "./support/forFile.ts";

const port = await forFile(freePort);
const home = `http://127.0.0.1:${port}`;
const servers = makeServers();
const tracker = await forFile(makeEventTracker({ receiver: home }));
servers.add("tracker", tracker.url);
const machine = await forFile(makeMachine);
const site = makeSite({ origin: home, port });
const start = () =>
  machine.start(
    {},
    {
      // As if it could be reached from anywhere.
      site: Layer.succeed(Site, { ...site, publicHome: home, isReached: Effect.succeed(true) }),
      port,
      mcpServers: servers.layer,
      eventQuiet: "200 millis",
    },
  );

let server: Server;
let headers: Record<string, string> = {};
let loft: Effect.Success<ReturnType<Server["loft"]>>;
beforeAll(() =>
  Effect.gen(function* () {
    server = yield* start();
    const setup = yield* server.request("POST /api/auth/setup", {
      body: { secret: server.setupSecret(), password: PASSWORD },
    });
    headers = { cookie: cookieOf(setup) };
    loft = yield* server.loft(headers);
    yield* loft["settings.change"]({ equipment: { "mcp/tracker": "on" }, eventWakesPerHour: 100 });
  }),
);

const decodeRows = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ content: Item.fields.content })));

const listener = Effect.gen(function* () {
  const { id } = yield* loft["threads.start"]({
    place: { parentId: null, environmentIds: [] },
    model: ModelId.make("demo/echo"),
    effort: null,
    message: { text: "hello", attachmentIds: [] },
  });
  yield* loft["subscriptions.subscribe"]({
    threadId: id,
    server: McpServerName.make("tracker"),
    event: "issue.opened",
    arguments: {},
    note: "Look at it",
    until: { events: null, at: null },
  });
  return id;
});
const heardBy = Effect.fnUntraced(function* (id: string) {
  const rows = yield* machine.sql(
    (sql) => sql`
      SELECT i.head AS content FROM items i JOIN branches b ON b.id = i.branch_id
      WHERE b.thread_id = ${id} ORDER BY i.position
    `,
  );
  return decodeRows(rows).flatMap(({ content }) =>
    content._tag === "Wake" ? content.happenings.map((one) => (one._tag === "Event" ? one.data : one._tag)) : [],
  );
});
const heard = (id: string, count: number) =>
  heardBy(id).pipe(waitUntil(`${count} events in thread ${id}`, (all) => all.length >= count));

const hookOf = Effect.fnUntraced(function* (id: string) {
  const [row] = yield* machine.sql(
    (sql) => sql<{ key: string; id: string | null }>`
      SELECT hook_key::text AS key, hook_id AS id FROM subscriptions WHERE thread_id = ${id}
    `,
  );
  return { key: row?.key ?? "", id: row?.id ?? "" };
});

// All else is in `subscriptionHooks.test.ts`. Here a server of Loft has the address, and the secret in its database.
it.live("hears by webhook, also what was sent while it was away, and without a session", () =>
  Effect.gen(function* () {
    const id = yield* listener;
    const hook = yield* hookOf(id);
    expect(hook.id).not.toBe("");
    tracker.open("one");
    yield* heard(id, 1);

    yield* server.stop;
    tracker.open("two");
    server = yield* start();
    loft = yield* server.loft(headers);
    yield* heard(id, 2);
    // The same subscription goes on: the server was not asked for another.
    expect(yield* hookOf(id)).toEqual(hook);
    expect(yield* heardBy(id)).toEqual(['{"title":"one"}', '{"title":"two"}']);
  }),
);
