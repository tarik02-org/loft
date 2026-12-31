import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Thread from "@loft/domain/Thread";
import { onlyIn } from "@loft/domain/Zones";
import { modern } from "@loft/mcp/testing/servers";
import { letGo, makeWorkshop, makeWorkshopServer } from "@loft/mcp/testing/workshop";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { expect } from "@effect/vitest";

import type { Process } from "../loft/spawnedServer.ts";
import { call } from "../plain.ts";
import { EVERYTHING } from "../policies.ts";
import { startOutside } from "./mcpServer.ts";

const EVERYWHERE = { name: "Workshops", holds: [{ _tag: "Everywhere" }], lines: EVERYTHING } as const;
let count = 0;

/** Adds an MCP server to a server that is a process of its own, with a tool that takes until the test lets it go. */
const addSlowServer = Effect.fnUntraced(function* ({ loft }: Pick<Process, "loft">) {
  const workshop = makeWorkshop();
  const name = McpServerName.make(`workshop${(count += 1)}`);
  const { url } = yield* startOutside(() => modern(() => makeWorkshopServer(workshop)).serve);
  yield* loft["mcp.create"]({
    name,
    title: name,
    at: atAddress(url, true),
    signIn: { _tag: "None" },
    zones: onlyIn(...(yield* loft["zones.list"]()).map(({ id }) => id)),
    level: "on",
  });
  // Else a person would be asked, and nobody is here.
  const policies = yield* loft["policies.list"]();
  yield* policies.some((one) => one.name === EVERYWHERE.name) ? Effect.void : loft["policies.create"](EVERYWHERE);
  return { workshop, name };
});

/**
 * Another server takes the place of one whose agent is at such a call. The call is made once, ends where it was begun,
 * and its agent goes on with what it came to. Answers with what kinds of things the thread shows then.
 */
export const endsFirst = Effect.fnUntraced(function* (
  old: Pick<Process, "loft" | "health" | "stop">,
  next: Pick<Process, "loft" | "items" | "start">,
  begin: (text: string) => Effect.Effect<Thread.ThreadId, unknown>,
) {
  const { name, workshop } = yield* addSlowServer(old);
  const id = yield* begin(call(`${name}__send`, {}));
  yield* Effect.sync(() => workshop.calls.length).pipe(waitUntil("the call to begin outside", (calls) => calls === 1));
  yield* next.start;
  const stopped = yield* Effect.forkChild(old.stop, { startImmediately: true });
  // It has given its threads away by the time that it leads pages to the other one.
  yield* old.health.pipe(waitUntil("the old one to say that it stops", (health) => health?.status !== 200));
  const after = yield* begin("to the next one");
  const contentsOf = (of: Thread.ThreadId) => Effect.map(next.items(of), (all) => all.map(({ content }) => content));
  const restsWith = (of: Thread.ThreadId, last: string) =>
    Effect.gen(function* () {
      const state = (yield* next.loft["threads.list"]()).find((one) => one.id === of)?.state;
      return { state, contents: yield* contentsOf(of) };
    }).pipe(
      waitUntil(`thread ${of} at rest`, ({ contents, state }) => state !== "running" && contents.at(-1)?._tag === last),
      Effect.map(({ contents }) => contents),
    );
  yield* restsWith(after, "Assistant");
  expect({ calls: workshop.calls.length, cut: workshop.cancelled, isOver: stopped.pollUnsafe() !== undefined }).toEqual(
    { calls: 1, cut: 0, isOver: false },
  );
  letGo(workshop);
  yield* Fiber.join(stopped);
  const contents = yield* restsWith(id, "Assistant");
  expect({ calls: workshop.calls.length, cut: workshop.cancelled }).toEqual({ calls: 1, cut: 0 });
  expect(contents.find(({ _tag }) => _tag === "ToolResult")).toMatchObject({
    isError: false,
    text: expect.stringContaining("done"),
  });
  return contents.map(({ _tag }) => _tag);
}, Effect.orDie);
