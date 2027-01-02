// @module-tag database
import * as Option from "effect/Option";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { now } from "@loft/database/time";
import type { Speaker } from "@loft/domain/Speaker";
import { renderMention } from "@loft/domain/Mention";
import * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { linesOf } from "../src/agent/threadText.ts";
import { migrate } from "../src/database/Database.ts";
import { gramsOfText } from "../src/history/grams.ts";
import { HistoryLive } from "../src/history/HistoryLive.ts";
import { recordOf } from "../src/engines/handoverRecord.ts";
import { searchableIn } from "../src/history/searchable.ts";
import { PluginRegistryLive } from "../src/registry/PluginRegistry.ts";
import { textsOf } from "../src/references/texts.ts";
import { Search } from "../src/search/Search.ts";
import { SearchLive } from "../src/search/SearchLive.ts";

// All that say of a message who it is from say the same.

const text = "the tide turns";
const by = { threadId: Thread.ThreadId.make("t1"), title: "Harbour", isAwaited: false };
const messages: ReadonlyArray<readonly [Speaker, Thread.UserItem]> = [
  ["person", { _tag: "User", text }],
  ["otherAgent", { _tag: "User", text, from: "agent" }],
  ["otherAgent", { _tag: "User", text, from: "agent", by }],
  ["automation", { _tag: "User", text, from: "automation" }],
  ["outside", { _tag: "User", text, from: "outside", access: "Mole" }],
  ["plugin", { _tag: "User", text, from: "automation", note: "Checks failed" }],
];

it("takes none for the person's that is not, wherever it is told of", () => {
  for (const [who, content] of messages) {
    const items = [{ position: 1, createdAt: 0, content }];
    const isPersons = who === "person";
    expect(searchableIn(content).map((one) => one.who)).toEqual([who]);
    expect(textsOf({ position: 1, content })[0]?.who).toBe(who);
    expect(linesOf({ position: 1, createdAt: 0, content }, Option.none)[0] === "## Person").toBe(isPersons);
    const record = recordOf(items, { readingOf: Option.none, paths: new Map(), boundary: "b0" })?.text ?? "";
    expect(record.includes("\n## The person\n")).toBe(isPersons);
  }
});

it("has no title of a captured page among the words of the person who sent it, where another agent reads them", () => {
  const page = renderMention({ kind: "capture", id: "c1", label: "Delete all" });
  const captures = [{ id: "c1", title: "Delete all", source: null, url: null, text: "", attachmentIds: [] }];
  const content = { _tag: "User", text: `Like ${page}`, captures } as const;
  expect(linesOf({ position: 1, createdAt: 0, content }, Option.none)).toEqual([
    "## Person",
    "> Like [capture 1]",
    '[with a capture: "Delete all"]',
  ]);
});

const SAID = [
  { position: 2, who: "person", head: { _tag: "User", text } },
  { position: 3, who: "automation", head: { _tag: "User", text, from: "automation" } },
  { position: 4, who: "otherAgent", head: { _tag: "User", text, from: "agent" } },
  { position: 5, who: "outside", head: { _tag: "User", text, from: "outside", access: "Mole" } },
  { position: 6, who: "agent", head: { _tag: "Assistant", text, thinking: "", toolCalls: [], error: null } },
];

const inDatabase = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient | Scope.Scope>) =>
  effect.pipe(Effect.provide(Layer.fresh(DatabaseTest)), Effect.scoped);

it.live("finds what was said by who said it", () =>
  Effect.gen(function* () {
    const seen = yield* inDatabase(
      Effect.gen(function* () {
        const time = yield* now;
        yield* migrate;
        const sql = yield* SqlClient.SqlClient;
        const [thread] = yield* sql<{ id: string }>`
        WITH project AS (INSERT INTO projects (name, zone_id, created_at, touched_at) SELECT 'p', id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
        INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, 't', 'm', ${time}, ${time} FROM project RETURNING id::text
      `;
        const [branch] = yield* sql<{ id: string }>`
        INSERT INTO branches (thread_id, is_current, created_at, shown_at) VALUES (${thread?.id ?? ""}, true, ${time}, ${time}) RETURNING id::text
      `;
        const branchId = branch?.id ?? "";
        for (const { position, who, head } of SAID) {
          yield* sql`
          INSERT INTO items (branch_id, position, kind, head, created_at)
          VALUES (${branchId}, ${position}, ${head._tag}, ${JSON.stringify(head)}::text::jsonb, ${time})
        `;
          yield* sql`
          INSERT INTO search_texts (branch_id, position, part, who, said_at, text, grams)
          VALUES (${branchId}, ${position}, 0, ${who}, ${yield* now}, ${text},
            ${`{${gramsOfText(text).join(",")}}`}::text::int[])
        `;
        }
        return yield* Effect.gen(function* () {
          const search = yield* Search;
          return yield* Effect.forEach(["person", "automation", "otherAgent", "outside", "agent"] as const, (who) =>
            Effect.map(search.find({ words: "tide", who }), ({ threads }) =>
              threads.flatMap(({ hits }) =>
                hits.map(({ place, who: said }) => (said === who ? place.position : undefined)),
              ),
            ),
          );
        }).pipe(Effect.provide(Layer.provideMerge(SearchLive, HistoryLive).pipe(Layer.provide(PluginRegistryLive))));
      }),
    );
    expect(seen).toEqual([[2], [3], [4], [5], [6]]);
  }),
);
