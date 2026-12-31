import { now } from "@loft/database/time";
import type { Answer } from "@loft/domain/Request";
import type { Settings } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import type { Fragment } from "@loft/domain/Reference";
import type { MemoryChange, MemoryScope } from "@loft/plugin-memory/Memory";
import type { Environment } from "@loft/domain/Environment";
import type { ZoneId } from "@loft/domain/Zone";
import { Dreaming } from "@loft/plugin-memory/server/Dreaming";
import { Memories } from "@loft/plugin-memory/server/Memories";
import { memoryPlugin } from "@loft/plugin-memory/server/plugin";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { Requests } from "../../../src/access/Requests.ts";
import { Threads } from "../../../src/threads/Threads.ts";
import { askedBy, settled, start, thread, zone } from "../loft/acting.ts";
import { call, resultOf } from "../plain.ts";
import { lettingOut } from "../lettingOut.ts";
import { saveSettings } from "../saidSettings.ts";
import { projectIn } from "../threads.ts";
import { askHidden, use as useTool } from "../tools.ts";

const app = lettingOut([memoryPlugin], Memories);
const dreams = lettingOut([memoryPlugin], Dreaming, "dreams");
/** For a server whose memories a test looks at beside its agents. */
export const WITH_MEMORY = [memoryPlugin, app.plugin, dreams.plugin];
/** The same of what tidies them. */
export const dreaming = dreams.services;
/** What the plugin has for its own parts. */
export const remembering = app.services;

/** What the tests of memories begin with again. */
export const forgetAll = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM plugin_memory.memories`;
  yield* sql`DELETE FROM plugin_memory.dreams`;
  yield* saveSettings({});
});

export const project = Effect.fnUntraced(function* (zoneId: ZoneId, name: string, settings: Settings = {}) {
  return yield* projectIn(zoneId, { name, settings });
});
/** As if an agent of the thread had worked in a checkout. */
export const checkout = Effect.fnUntraced(function* (
  { projectId }: Pick<Thread.Thread, "projectId">,
  { id }: Pick<Environment, "id">,
  remote: string,
) {
  yield* (yield* SqlClient.SqlClient)`
    INSERT INTO seen_checkouts (project_id, environment_id, path, remote, created_at)
    VALUES (${projectId}, ${id}, ${`/work/${remote}`}, ${remote}, ${yield* now})
  `;
});

/** What a tool answered in the thread. */
export const use = Effect.fnUntraced(function* (
  { id }: Pick<Thread.Thread, "id">,
  name: string,
  input: Record<string, unknown>,
) {
  return yield* useTool(id, name, input);
});
export const textOf = Effect.fnUntraced(function* (...args: Parameters<typeof use>) {
  const { text, isError } = yield* use(...args);
  return isError ? yield* Effect.die(new Error(text)) : text;
});
export const fact = (name: string, more: Record<string, unknown> = {}) => ({
  name,
  description: `About ${name}`,
  type: "project",
  body: `All of ${name}.`,
  ...more,
});
export const save = (at: Pick<Thread.Thread, "id">, name: string, more?: Record<string, unknown>) =>
  textOf(at, "memory_save", fact(name, more));
/** All there are, by name, as the person sees them. */
export const kept = Effect.gen(function* () {
  const memories = yield* remembering;
  const all = yield* Effect.forEach(yield* memories.find(""), ({ id }) => memories.get(id));
  return new Map(all.map((memory) => [memory.name, memory]));
});
export const named = Effect.fnUntraced(function* (name: string) {
  const memory = (yield* kept).get(name);
  return memory ?? (yield* Effect.die(new Error(`There is no ${name}`)));
});
export const seen = Effect.fnUntraced(function* (name: string) {
  const { id, version } = yield* named(name);
  return { id, version };
});

export const asked = Effect.fnUntraced(function* ({ id }: Pick<Thread.Thread, "id">) {
  const [request] = yield* askedBy(id);
  return request ?? (yield* Effect.die(new Error("Nothing was asked")));
});
export const YES: Answer = { _tag: "Approved" };
/** Calls a tool that asks, answers, and tells what was asked and what came of it. */
export const useAnd = Effect.fnUntraced(function* (
  at: Pick<Thread.Thread, "id">,
  name: string,
  input: Record<string, unknown>,
  answer: Answer,
  meanwhile: Effect.Effect<unknown, never, SqlClient.SqlClient> = Effect.void,
) {
  const position = (yield* (yield* Threads).itemsAfter(at.id, 0)).at(-1)?.position ?? 0;
  yield* start(at.id, call(name, input));
  const request = yield* asked(at);
  yield* meanwhile;
  yield* (yield* Requests).answer(request.id, answer);
  const { text, isError } = yield* Effect.fromNullishOr(resultOf(yield* settled(at.id, position)));
  return { request, text, isError };
});
export const apply = Effect.fnUntraced(function* (message: string, ...changes: ReadonlyArray<MemoryChange>) {
  return yield* (yield* remembering).apply({ message, changes });
});
export const created = (name: string, scope: MemoryScope, more: Partial<MemoryChange & { _tag: "Create" }> = {}) =>
  ({
    _tag: "Create",
    name,
    description: `About ${name}`,
    type: "project",
    body: `All of ${name}.`,
    scope,
    ...more,
  }) satisfies MemoryChange;
export const GLOBAL: MemoryScope = { _tag: "Global" };

/** A thread of a zone and a project of its own. */
export const place = Effect.gen(function* () {
  return yield* thread([], (yield* project((yield* zone).id, "p")).id);
});
export const positionOf = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string) {
  const items = yield* (yield* Threads).itemsAfter(id, 0);
  return items.findLast(({ content }) => "text" in content && content.text === text)?.position ?? 0;
});
export const useHidden = (at: Thread.Thread, name: string, input: Record<string, unknown>) =>
  askHidden(at.id, name, input);
export const saveFor = (at: Thread.Thread, name: string, origin: string, more: Record<string, unknown> = {}) =>
  useHidden(at, "memory_save", fact(name, { origin, ...more }));
/** What stands at the place itself, which must be there. */
export const written = Effect.fnUntraced(function* ({ threadId, position, path, ...range }: Fragment) {
  const items = yield* (yield* Threads).itemsAround(threadId, position, 0);
  const content = items.find((item) => item.position === position)?.content;
  return path === "/text" && content !== undefined && "text" in content
    ? content.text.slice(range.start, range.end)
    : undefined;
});
