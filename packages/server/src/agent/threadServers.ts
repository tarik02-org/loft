import type { McpServer, McpServerName } from "@loft/domain/McpServer";
import type * as Thread from "@loft/domain/Thread";
import type * as Tool from "@loft/engine/Tool";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equivalence from "effect/Equivalence";
import * as Queue from "effect/Queue";
import * as Digest from "effect/crypto/Digest";

import type { McpSeen } from "../mcp/McpRegistry.ts";
import { McpServers } from "../mcp/McpServers.ts";
import { McpTools } from "../mcp/McpTools.ts";
import type { McpKnown } from "../mcp/McpTools.ts";
import { describe, isNamedIn, NO_TOOLS, titleOf, withRoom, wordsOf } from "../mcp/offer.ts";
import type { OfferedServer } from "../mcp/offer.ts";
import { asServer, makeOwnServers } from "./ownServers.ts";
import { makeServerCalls } from "./serverCalls.ts";

/** How long a thread waits for all servers before it goes on without those that have not answered. */
const PATIENCE = Duration.seconds(3);
const areSame = Arr.makeEquivalence<unknown>(Equivalence.strictEqual());

/** The MCP servers as one thread uses them, with connections of its own. */
export const makeThreadServers = Effect.fn("makeThreadServers")(function* ({
  id: threadId,
  projectId,
}: Pick<Thread.Thread, "id" | "projectId">) {
  const servers = yield* McpServers;
  const lists = yield* McpTools;
  const digest = yield* Digest.Digest;

  const own = yield* makeOwnServers(threadId);
  /** That one of these has other tools. One word is enough for all that there is to hear. */
  const news = yield* Queue.sliding<void>(1);
  const calls = yield* makeServerCalls({
    thread: { id: threadId, projectId },
    own,
    changed: Effect.asVoid(Queue.offer(news, undefined)),
  });

  const toolsetOf = ({
    server: { name },
    known: { seen },
    tools,
    isDeferred,
    isOwn = false,
  }: OfferedServer): Tool.Toolset => ({
    name,
    description: `the MCP server ${name}${titleOf(seen)}, ${tools.length} tools`,
    isDeferred,
    tools: tools.map((one) => ({
      name: one.slug,
      description: one.description,
      parameters: one.schema.parameters,
      ...(one.answers === undefined ? {} : { answers: one.answers }),
      // It asks the person, and finds by itself how far it got.
      resumable: true,
      // Nobody here knows how long a server takes.
      leavable: true,
      readOnly: one.tool.hints.isReadOnly,
      run: (input, asked) => calls.call({ name, isOwn }, one, input, asked),
    })),
  });

  /** The same list for the same tools, so that nothing is installed anew. */
  let last: { readonly key: ReadonlyArray<unknown>; readonly toolsets: ReadonlyArray<Tool.Toolset> } = {
    key: [],
    toolsets: [],
  };

  let offered: ReadonlyArray<OfferedServer> = [];
  /** Whose own words the agent has. */
  const heard = new Set<McpServerName>();
  const hear = (part: OfferedServer): ReadonlyArray<string> => {
    heard.add(part.server.name);
    return wordsOf(part);
  };

  const described = (name: McpServerName, seen: McpSeen) =>
    Effect.provideService(describe(name, seen), Digest.Digest, digest);

  const offerOf = Effect.fnUntraced(function* (look: (server: McpServer) => Effect.Effect<McpKnown>) {
    const usable = yield* Effect.orDie(servers.usable(projectId, threadId));
    const taken = new Set(usable.map(({ name }) => name));
    // One that the person has given the name to since is theirs.
    const ours = own.list().filter(({ name, seen }) => seen !== null && !taken.has(name));
    const found = yield* Effect.forEach(
      [
        ...usable.map((server) => ({ server, isOwn: false, known: look(server) })),
        ...ours.map((one) => ({
          server: asServer(one),
          isOwn: true,
          known: Effect.succeed<McpKnown>({ seen: one.seen, problem: null }),
        })),
      ],
      Effect.fnUntraced(function* ({ server, isOwn, known: asking }) {
        const known = yield* asking;
        const tools = known.seen === null ? NO_TOOLS : yield* described(server.name, known.seen);
        return { server, isOwn, known, tools };
      }),
      { concurrency: "unbounded" },
    );
    const direct = withRoom(found.map(({ server: { name }, tools }) => ({ name, tools })));
    const parts = found.map(({ server, isOwn, known, tools }): OfferedServer => ({
      server,
      isOwn,
      known,
      tools,
      isDeferred: !direct.has(server.name),
    }));
    offered = parts;
    const key = parts.flatMap(({ server, tools, isDeferred }) => [server.name, tools, isDeferred]);
    if (!areSame(key, last.key)) {
      last = { key, toolsets: parts.filter(({ tools }) => tools.length > 0).map(toolsetOf) };
    }
    return { toolsets: last.toolsets, parts };
  });

  const known = offerOf(lists.known);
  return {
    /** Those that the agent has connected itself. */
    own: { ...own, connect: calls.connect, letGo: calls.letGo },
    /** Offers what is known each time that one of these has other tools, for as long as this runs. */
    changing: (give: (offer: typeof known) => Effect.Effect<unknown>) =>
      Effect.forever(Effect.andThen(Queue.take(news), give(known))),
    /** From what is known, for calls that go on after a restart: they cannot wait for a server that may be down. */
    remembered: Effect.map(known, ({ toolsets }) => toolsets),
    /** For the next message. A server that is slow or down holds nobody up, and the agent is told. */
    offer: offerOf(
      Effect.fnUntraced(function* (server) {
        // One in an environment would be started for that, so what it said last has to do.
        const before = server.at._tag === "Address" ? undefined : yield* lists.known(server);
        return before === undefined || before.seen === null ? yield* lists.ask(server, PATIENCE) : before;
      }),
    ),
    /** Offers what is known each time that a server has answered which the last offer went on without. */
    later: (give: (offer: typeof known) => Effect.Effect<unknown>) =>
      Effect.suspend(() =>
        Effect.forEach(
          offered.filter(({ known: { isComing } }) => isComing),
          ({ server }) => Effect.andThen(lists.answered(server), give(known)),
          { concurrency: "unbounded", discard: true },
        ),
      ),
    /**
     * Waits for servers that a script names and that have never said what they have, and offers what is known then. One
     * that nobody asks now is not waited for. `has` says whether the script has the tools of a server: one may have
     * answered just now, with its tools still on their way.
     */
    named: (
      code: string,
      has: (name: McpServerName) => boolean,
      give: (offer: typeof known) => Effect.Effect<unknown>,
    ) =>
      Effect.suspend(() => {
        const missing = offered.filter(
          ({ server: { name }, known: { seen }, tools }) =>
            isNamedIn(code, name) && (seen === null || (tools.length > 0 && !has(name))),
        );
        return missing.length === 0
          ? Effect.void
          : Effect.forEach(missing, ({ server }) => lists.answered(server), {
              concurrency: "unbounded",
              discard: true,
            }).pipe(Effect.andThen(give(known)), Effect.asVoid);
      }),
    /** What a server says of itself, for the agent. */
    hear,
    /** The same with the first result of a tool of it. */
    asides: (tool: string): ReadonlyArray<string> => {
      const part = offered.find(({ tools }) => tools.some(({ slug }) => slug === tool));
      return part === undefined || heard.has(part.server.name) ? [] : hear(part);
    },
  };
});
