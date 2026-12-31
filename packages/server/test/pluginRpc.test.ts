// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { PluginId } from "@loft/domain/Plugin";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { RpcClientError } from "effect/rpc/RpcClientError";
import * as Schema from "effect/Schema";
import * as Latch from "effect/Latch";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { openPage } from "./support/loft/openPage.ts";
import { NotesRpcs, notesPlugin } from "./support/kits/pluginsForTests.ts";
import { forFile } from "./support/forFile.ts";

const machine = await forFile(makeMachine);
const server = await forFile(machine.start({}, { plugins: [notesPlugin] }));
const headers = await forFile(
  Effect.gen(function* () {
    return {
      cookie: cookieOf(
        yield* server.request("POST /api/auth/setup", {
          body: { secret: server.setupSecret() ?? "", password: PASSWORD },
        }),
      ),
    };
  }),
);

/** As the app connects, with a session. */
const page = openPage(`ws://${server.host}/api/rpc`, headers);

it.live("answers a plugin's half in the app over the page's WebSocket, and tells it of changes by itself", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.gen(function* () {
      const notes = yield* (yield* page).plugin("notes", NotesRpcs);
      const isWatching = yield* Latch.make();
      const watching = yield* notes.watch().pipe(
        Stream.tap(() => isWatching.open),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkScoped,
      );
      yield* isWatching.await;
      yield* notes.add({ text: "bread" });
      return yield* Fiber.join(watching);
    }).pipe(Effect.scoped);
    expect(seen).toEqual([[], ["bread"]]);
  }),
);

it.live("wakes a thread with what a plugin tells it, once for each thing", () =>
  Effect.gen(function* () {
    const { id } = yield* (yield* server.loft(headers))["threads.start"]({
      place: { parentId: null, environmentIds: [] },
      model: ModelId.make("demo/echo"),
      effort: null,
      message: { text: "hello", attachmentIds: [] },
    });
    // What comes before the agent has read its message is told with that, and wakes nobody.
    yield* machine.sql((sql) =>
      sql`SELECT 1 FROM threads WHERE id = ${id} AND state = 'idle' AND last_position >= 2`.pipe(
        waitUntil("the agent to rest after its first answer", (rows) => rows.length > 0),
      ),
    );
    yield* Effect.gen(function* () {
      const notes = yield* (yield* page).plugin("notes", NotesRpcs);
      yield* notes.tell({ threadId: id, key: "one", text: "the <b>oven</b> is hot" });
      yield* notes.tell({ threadId: id, key: "one", text: "the oven is hot again" });
    }).pipe(Effect.scoped);
    const answered = yield* machine.sql((sql) =>
      sql<{ text: string }>`
      SELECT i.head->>'text' AS text FROM items i JOIN branches b ON b.id = i.branch_id
      WHERE b.thread_id = ${id} AND i.kind = 'Assistant' AND i.head->>'text' LIKE 'This woke me%'
    `.pipe(waitUntil("an answer to what woke it", (rows) => rows.length > 0)),
    );
    expect(answered).toEqual([{ text: "This woke me: Item of notes/note" }]);
    const notes = yield* machine.sql(
      (sql) => sql<{ kind: string; head: unknown }>`
      SELECT i.kind, i.head FROM items i JOIN branches b ON b.id = i.branch_id
      WHERE b.thread_id = ${id} AND i.kind LIKE 'notes/%'
    `,
    );
    // Not what the second one said.
    expect(notes).toMatchObject([
      {
        kind: "notes/note",
        head: { version: 2, data: { text: "the <b>oven</b> is hot" }, text: "A note: the <b>oven</b> is hot" },
      },
    ]);
  }),
);

const decodeToken = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ secret: Schema.String })));
/** What a script signs in with. */
const tokenWith = Effect.fnUntraced(function* (limits: unknown) {
  const { text } = yield* server.request("POST /api/auth/tokens", {
    headers,
    body: { name: `script ${JSON.stringify(limits)}`, limits, days: null },
  });
  return { authorization: `Bearer ${decodeToken(text).secret}` };
});
const asked = (by: Record<string, string>, body: unknown, plugin = "notes") =>
  server.request(`POST /api/plugins/${plugin}/rpc`, { headers: by, body });

it.live("answers scripts as it does the app, by a POST with one request or several", () =>
  Effect.gen(function* () {
    const script = yield* tokenWith(null);
    const added = yield* asked(script, { tag: "add", payload: { text: "from a script" } });
    expect(added.status).toBe(200);
    expect(JSON.parse(added.text)).toMatchObject({ _tag: "Exit", exit: { _tag: "Success" } });
    const several = yield* asked(script, [
      { tag: "all", id: "one" },
      { tag: "tell", id: "two" },
    ]);
    const lines = several.text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines.find(({ requestId }) => requestId === "one")?.exit.value).toContain("from a script");
    // Without what it takes.
    expect(lines.find(({ requestId }) => requestId === "two")?.exit._tag).toBe("Failure");
    expect((yield* asked(script, { tag: "all" }, "nothing")).status).toBe(404);
    // A script is no person, and the plugin can know that.
    const behind = Effect.fnUntraced(function* (by: Record<string, string>) {
      return JSON.parse((yield* asked(by, { tag: "behind" })).text).exit.value;
    });
    expect(yield* behind(script)).toContain("script null");
    expect(yield* behind(headers)).toBeNull();
  }),
);

it.live("is closed to an access with limits, to nobody, and to pages of other sites", () =>
  Effect.gen(function* () {
    const limited = yield* tokenWith([{ level: "full", reach: { _tag: "Everywhere" } }]);
    const wish = { tag: "add", payload: { text: "from a stranger" } };
    const statuses = [
      yield* asked(limited, wish),
      yield* asked({}, wish),
      yield* asked({ ...headers, origin: "https://elsewhere.example" }, wish),
    ].map(({ status }) => status);
    expect(statuses).toEqual([403, 401, 403]);
    // Over the WebSocket, which such an access has for what is its own, no request of a plugin is known either.
    const over = yield* Effect.gen(function* () {
      const notes = yield* (yield* openPage(`ws://${server.host}/api/rpc`, limited)).plugin("notes", NotesRpcs);
      return [yield* Effect.exit(notes.add({ text: "from a stranger" })), yield* Effect.exit(notes.all())];
    }).pipe(Effect.scoped);
    expect(over.map(({ _tag }) => _tag)).toEqual(["Failure", "Failure"]);
    expect((yield* asked(headers, { tag: "all" })).text).not.toContain("from a stranger");
  }),
);

it.live("goes on over the same connection when a plugin is turned off and on again", () =>
  Effect.gen(function* () {
    const { loft: over, plugin, connections } = yield* page;
    const loft = yield* over(LoftRpcs);
    const notes = yield* plugin("notes", NotesRpcs);
    const begun = yield* Latch.make();
    const watching = yield* notes.watch().pipe(
      Stream.tap(() => begun.open),
      Stream.runDrain,
      Effect.forkScoped,
    );
    yield* begun.await;
    const id = PluginId.make("notes");
    yield* loft["plugins.turn"]({ id, isOn: false });
    expect(yield* Effect.flip(Fiber.join(watching))).toBeInstanceOf(RpcClientError);
    const waiting = yield* Effect.forkScoped(notes.all());
    yield* loft["plugins.turn"]({ id, isOn: true });
    expect(yield* Fiber.join(waiting)).toContain("bread");
    expect(connections()).toBe(1);
  }).pipe(Effect.scoped),
);

it.live("says which plugins there are, and turns one off for all pages", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.gen(function* () {
      const loft = yield* (yield* page).loft(LoftRpcs);
      const isWatching = yield* Latch.make();
      const watching = yield* loft["plugins.watch"]().pipe(
        Stream.tap(() => isWatching.open),
        Stream.map((all) => all.map(({ id, state }) => `${id} ${state._tag}`)),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkScoped,
      );
      yield* isWatching.await;
      yield* loft["plugins.turn"]({ id: PluginId.make("notes"), isOn: false });
      const missing = yield* Effect.flip(loft["plugins.turn"]({ id: PluginId.make("other"), isOn: false }));
      return { all: yield* Fiber.join(watching), missing: missing._tag };
    }).pipe(Effect.scoped);
    expect(seen).toEqual({
      all: [
        ["pi Running", "notes Running", "demo Running"],
        ["pi Running", "notes Off", "demo Running"],
      ],
      missing: "NotFound",
    });
    expect((yield* server.request("POST /api/plugins/notes/rpc", { headers, body: { tag: "all" } })).status).toBe(404);
  }),
);
