import { categoryOf } from "@loft/domain/Category";
import type { CredentialRef } from "@loft/domain/Credential";
import { MCP, refOf } from "@loft/domain/Equipment";
import { isOwnName, MCP_SERVER_NAME, McpAt, McpServerName } from "@loft/domain/McpServer";
import type { Environment } from "@loft/domain/Environment";
import { isThisMachine } from "@loft/domain/networks";
import type * as Thread from "@loft/domain/Thread";
import { WORKSPACE } from "@loft/domain/WorkspaceFile";
import { onlyIn } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import type { McpConnection } from "@loft/mcp/McpConnection";
import type { McpError } from "@loft/mcp/McpError";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Plural from "@loft/utils/Plural";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import type * as Scope from "effect/Scope";

import { Access } from "../access/Access.ts";
import type { Intended } from "../access/Access.ts";
import { isWholeComputer } from "../environments/isWholeComputer.ts";
import { Equipment } from "../equipment/Equipment.ts";
import { makeMcpKeeper } from "../mcp/keeper.ts";
import { McpServers } from "../mcp/McpServers.ts";
import { describe } from "../mcp/offer.ts";
import { problemOf } from "../mcp/problem.ts";
import { seenOf } from "../mcp/seen.ts";
import type { ThreadServer } from "../mcp/ThreadServerStore.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { environmentMeant } from "../projects/environmentMeant.ts";
import { Projects } from "../projects/Projects.ts";
import { asServer } from "./ownServers.ts";
import type { OwnServers } from "./ownServers.ts";
import { Places } from "./Places.ts";
import type { makeThreadCredentials } from "./threadCredentials.ts";

/** The servers that the agent of a thread has connected itself, and what goes on with them. */
export interface ConnectedServers extends Pick<OwnServers, "find" | "put" | "remove"> {
  readonly connect: (server: ThreadServer) => Effect.Effect<McpConnection, McpError | Tool.ToolFailure, Scope.Scope>;
  readonly letGo: (server: ThreadServer) => Effect.Effect<void>;
  /** Has the agent have the tools that there are by now, from its next step on. */
  readonly refresh: Effect.Effect<unknown>;
}

interface ConnectServerOptions extends Pick<Effect.Success<ReturnType<typeof makeThreadCredentials>>, "lend"> {
  readonly thread: Pick<Thread.Thread, "id" | "projectId">;
  readonly servers: ConnectedServers;
}

const isName = Schema.is(McpServerName);
const decodeAt = Schema.decodeUnknownOption(McpAt);
const MAX_LISTED = 50;
const listed = new Intl.ListFormat("en");

/** As names of tools are written, which is no change worth a word. */
const spelled = (name: string) => name.replaceAll("-", "_");

const LEFT_OUT = {
  HiddenCharacters: "its name has characters that nobody sees",
  NameTaken: "another tool has the same name",
} as const;

/** What helps who writes the server: what was agreed on, what came of its tools, and what was not taken and why. */
const report = Effect.fnUntraced(function* (name: McpServerName, connection: McpConnection) {
  const { server } = connection;
  const list = yield* connection.tools;
  const seen = yield* seenOf(connection);
  const offered = yield* describe(name, seen);
  const known = new Set(seen.tools.map((tool) => tool.name));
  const lines = offered.slice(0, MAX_LISTED).map(({ slug, tool, schema }) => {
    const says = Excerpt.start(Excerpt.line(tool.description), 100);
    const notes = [
      ...(slug === `${spelled(name)}__${spelled(tool.name)}`
        ? []
        : [`it is called so as models do not take \`${tool.name}\``]),
      ...(schema.note === "" ? [] : ["models are told some of its schema in words"]),
    ];
    return `- \`${slug}\` (${categoryOf({ name: tool.name, ...tool.hints })})${says === "" ? ": it has no description" : `: ${says}`}${notes.length === 0 ? "" : ` [${notes.join("; ")}]`}`;
  });
  const left = [
    ...list.leftOut.map((one) => `- \`${one.name}\`: ${LEFT_OUT[one.reason]}`),
    ...list.tools
      .filter((tool) => !known.has(tool.name))
      .map((tool) => `- \`${tool.name}\`: its schema is too large, or there are too many tools before it`),
  ];
  return [
    `\`${name}\` is connected: ${server.name === "" ? "it does not say its name" : `${server.name} ${server.version}`.trim()}, protocol ${server.protocolVersion}, with ${server.capabilities.length === 0 ? "no capabilities" : server.capabilities.join(", ")}.`,
    offered.length === 0
      ? "It has no tools."
      : [
          `You have ${Plural.count(offered.length, "tool")} of it from your next step on:`,
          ...lines,
          ...(offered.length > MAX_LISTED ? [`and ${offered.length - MAX_LISTED} more`] : []),
        ].join("\n"),
    ...(left.length === 0 ? [] : [["Not taken:", ...left].join("\n")]),
  ].join("\n\n");
});

/** Lets an agent connect an MCP server by itself: for its thread, or once the person agrees for its project. */
export const makeConnectServerTool = Effect.fn("makeConnectServerTool")(function* ({
  thread: { id: threadId, projectId },
  lend,
  servers,
}: ConnectServerOptions) {
  const access = yield* Access;
  const equipment = yield* Equipment;
  const known = yield* McpServers;
  const keeper = yield* makeMcpKeeper();
  const { named } = yield* Places;
  const projects = yield* Projects;
  const toolSets = (yield* PluginRegistry).toolSets;
  const digest = yield* Digest.Digest;

  const checkName = Effect.fnUntraced(function* (name: string, isForProject: boolean) {
    if (!isName(name)) {
      return yield* Tool.failed(
        `"${name}" cannot be its name: ${MCP_SERVER_NAME.title.toLowerCase()}, no more than ${MCP_SERVER_NAME.maxLength}.`,
      );
    }
    const all = yield* isForProject ? known.list : Effect.orDie(known.usable(projectId, threadId));
    if (isOwnName(name) || (yield* toolSets.ownerOf(name)) !== undefined || all.some((one) => one.name === name)) {
      return yield* Tool.failed(`There is something else that is called \`${name}\`. Give the server another name.`);
    }
    return name;
  });

  const environmentAt = Effect.fnUntraced(function* (at: string | undefined) {
    const environment = environmentMeant(yield* Effect.orDie(projects.equipped(projectId, threadId)), at);
    if (environment === undefined) {
      return yield* Tool.failed(
        at === WORKSPACE
          ? "No server runs in `workspace`. Name an environment in `at`."
          : at === undefined
            ? "Say in `at` which environment it is in."
            : `There is no environment \`${at}\` here.`,
      );
    }
    return environment;
  });

  return Tool.own({
    name: "connect_mcp",
    rareFor: "connecting MCP servers",
    description:
      "Connect an MCP server yourself, such as one that you are writing: a `command` in an environment that speaks over stdio, or a `url`. Its tools are yours from your next step on. After you have changed it, connect it again with its `name` alone. What it prints to stderr is in a terminal, which you see with `see_terminal`.",
    input: Schema.Struct({
      name: Schema.NonEmptyString.annotate({
        description: "What you call it: its tools are `<name>__<tool>`, with `_` for each `-`",
      }),
      at: Schema.optionalKey(
        Schema.String.annotate({ description: "The environment that it runs in. Not for an address on the internet" }),
      ),
      command: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Starts it, as a line for bash" })),
      url: Schema.optionalKey(
        Schema.NonEmptyString.annotate({
          description: "In the place of a command. One on localhost is asked from inside of the environment",
        }),
      ),
      folder: Schema.optionalKey(
        Schema.NonEmptyString.annotate({ description: "Where the command runs. Without it, where yours begin" }),
      ),
      variables: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
      credentials: Schema.optionalKey(
        Schema.Record(Schema.String, Schema.String).annotate({
          description: 'More variables of the command, filled with credentials: {"API_TOKEN": "loft/tides"}',
        }),
      ),
      credential: Schema.optionalKey(
        Schema.String.annotate({ description: "What a `url` is signed in to with, by its name" }),
      ),
      for: Schema.optionalKey(
        Schema.Literals(["thread", "project"]).annotate({
          description:
            "`thread`, as without it, for this conversation alone. `project` for all of its conversations and for good: the person is asked",
        }),
      ),
      end: Schema.optionalKey(Schema.Boolean.annotate({ description: "Ends it, and takes its tools away" })),
    }),
    // It asks the person. To connect twice does no harm.
    resumable: true,
    leavable: true,
    run: Effect.fnUntraced(function* (given, { callId }) {
      const { name: asked, for: whose = "thread", end = false } = given;
      const before = servers.find(asked);
      if (end) {
        if (before === undefined) {
          return yield* Tool.failed(`You have connected no server that is called \`${asked}\`.`);
        }
        yield* servers.letGo(before);
        yield* servers.remove(before.name);
        yield* servers.refresh;
        return `\`${asked}\` is not connected any more.`;
      }
      if (given.command !== undefined && given.url !== undefined) {
        return yield* Tool.failed("Say either `command` or `url`.");
      }
      const isAgain = given.command === undefined && given.url === undefined;
      if (isAgain && before === undefined) {
        return yield* Tool.failed(
          `You have connected no server that is called \`${asked}\` yet. Say its \`command\`, or its \`url\`.`,
        );
      }
      const name = yield* checkName(asked, whose === "project");

      const { url } = given;
      const host = url === undefined ? undefined : URL.parse(url)?.hostname;
      const isOutside = isAgain
        ? before?.at._tag === "Address"
        : url !== undefined && host !== undefined && !isThisMachine(host);
      if (isOutside && given.at !== undefined) {
        return yield* Tool.failed("Only an address on localhost is in an environment. Say the other one without `at`.");
      }
      const environment: Environment | undefined = isOutside
        ? undefined
        : yield* environmentAt(
            isAgain && before !== undefined && before.at._tag !== "Address"
              ? (yield* Effect.orDie(projects.equipped(projectId, threadId))).environments.find(
                  ({ id }) => before.at._tag !== "Address" && id === before.at.environmentId,
                )?.name
              : given.at,
          );
      const place = environment === undefined ? undefined : yield* named(threadId, environment.name);
      yield* place?.canBeUsed ?? Effect.void;

      const lentTo = isAgain && before?.at._tag === "Command" ? before.at.credentials : (given.credentials ?? {});
      const signedInWith = isAgain ? before?.credential : given.credential;
      const wanted = isAgain
        ? before?.at
        : environment === undefined
          ? { _tag: "Address", url, isPrivate: false }
          : url !== undefined
            ? { _tag: "AddressThere", environmentId: environment.id, url }
            : {
                _tag: "Command",
                environmentId: environment.id,
                command: given.command,
                folder: given.folder ?? null,
                variables: given.variables ?? {},
                credentials: lentTo,
              };
      const at = yield* Effect.catchTag(Effect.fromOption(decodeAt(wanted)), "NoSuchElementError", () =>
        Tool.failed(
          url === undefined
            ? "The names of variables have letters, digits and underscores alone."
            : `${url} is no address of a server. It begins with http:// or https://.`,
        ),
      );

      const detail = at._tag === "Command" ? at.command : at.url;
      const id = { threadId, callId };
      const about = listed.format([
        `It is called ${name} here`,
        ...(at._tag === "Command" && at.folder !== null ? [`runs in ${at.folder}`] : []),
        ...(at._tag === "Command" && Object.keys(at.variables).length > 0
          ? [
              `gets ${Object.entries(at.variables)
                .map(([variable, value]) => `${variable}=${value}`)
                .join(", ")}`,
            ]
          : []),
        ...Object.entries(lentTo).map(([variable, ref]) => `gets ${variable} from ${ref}`),
        ...(typeof signedInWith === "string" ? [`is signed in to with ${signedInWith}`] : []),
      ]);
      const lent = yield* lend(
        [...Object.values(lentTo), ...(typeof signedInWith === "string" ? [signedInWith] : [])],
        { place, isForGood: whose === "project" },
      );
      const { own: project } = yield* Effect.orDie(projects.equipped(projectId));
      const adding: Intended = {
        kind: "server.add",
        target: project.name,
        detail,
        about: `${about}. ${environment === undefined ? "What agents call it with goes there. " : `It is in ${environment.name}. `}All threads of the project can use it, and it is in Connections, under MCP.`,
        isAlwaysAsked: true,
      };
      const connecting: Intended =
        environment === undefined
          ? {
              kind: "server.reach",
              target: host ?? new URL(detail).hostname,
              detail,
              about: `${about}. What the agent calls it with goes there.`,
            }
          : {
              kind: "server.connect",
              target: environment.name,
              detail,
              about: `${about}.`,
              place: { isWholeComputer: isWholeComputer(environment) },
              isNeverInSandbox: true,
            };
      yield* access.checkAll(id, [
        ...(whose === "project" ? [adding, { ...connecting, isPartOf: true as const }] : [connecting]),
        ...lent.map((ref): Intended => ({
          kind: "credential.use",
          target: ref,
          detail: `For the MCP server ${name}, for as long as it is connected`,
          isPartOf: true,
        })),
      ]);
      const credential: CredentialRef | null = lent.find((ref) => ref === signedInWith) ?? null;

      if (before !== undefined) {
        yield* servers.letGo(before);
      }
      if (whose === "project") {
        const { zoneId } = yield* Effect.orDie(projects.get(projectId));
        yield* yield* Tool.CallNeedsEnd;
        yield* keeper
          .create({
            name,
            at,
            signIn: credential === null ? { _tag: "None" } : { _tag: "Credential", ref: credential },
            zones: onlyIn(zoneId),
            level: "off",
          })
          .pipe(
            // The person has agreed to just that. What an agent takes by itself is not here where it is Off.
            Effect.andThen(equipment.bring(projectId, refOf(MCP, name), "person")),
            Effect.catchTag(["NotFound", "Rejected"], ({ message }) =>
              Tool.failed(`${name} was not added: ${message}`),
            ),
          );
        if (before !== undefined) {
          yield* servers.remove(before.name);
        }
        yield* servers.refresh;
        const { problem, about: says } = yield* Effect.orDie(keeper.status(name));
        return problem === null
          ? `\`${name}\` is there for all threads of this project, with ${Plural.count(says?.tools.length ?? 0, "tool")}. You have them from your next step on.`
          : yield* Tool.failed(`\`${name}\` was added to the project, but does not work yet. ${problem.text}`);
      }

      const own = yield* servers.put({ name, at, credential, callId });
      return yield* servers.connect(own).pipe(
        Effect.flatMap((connection) => Effect.provideService(report(name, connection), Digest.Digest, digest)),
        Effect.scoped,
        Effect.catchTag(
          ["McpUnreachable", "McpSignInNeeded", "McpProtocolBroken", "McpRefused", "McpUnsupported", "McpStoreFailed"],
          (error) =>
            Tool.failed(
              `\`${name}\` is not connected. ${problemOf(asServer(own), error).text} Once that is mended, connect it again with its name alone.`,
            ),
        ),
        Effect.ensuring(servers.refresh),
      );
    }),
  });
});
