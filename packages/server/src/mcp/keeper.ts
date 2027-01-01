import { categoryOf, isDangerousByName } from "@loft/domain/Category";
import { isKey } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { NotFound, Rejected } from "@loft/domain/error";
import { environmentOf, isOwnName, McpServerName, placeOf } from "@loft/domain/McpServer";
import type {
  CreateMcpServer,
  McpAbout,
  McpAt,
  McpServer,
  McpSignIn,
  McpSignInChoice,
  McpStatus,
  SaveMcpServer,
} from "@loft/domain/McpServer";
import type { McpTrial, TryMcpServer } from "@loft/domain/McpTrial";
import { areBothSomewhere, isInNone, NO_ZONE } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { McpUnreachable } from "@loft/mcp/McpError";
import * as McpOAuth from "@loft/mcp/McpOAuth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Result from "effect/Result";

import { Catalog } from "../catalog/Catalog.ts";
import { Connections } from "../credentials/Connections.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { Machines } from "../machines/Machines.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { McpInside } from "./McpInside.ts";
import { McpRegistry } from "./McpRegistry.ts";
import type { McpSeen } from "./McpRegistry.ts";
import { McpServers } from "./McpServers.ts";
import { CALLBACK, McpSignIns } from "./McpSignIns.ts";
import { McpTools } from "./McpTools.ts";
import { dialMcp, privateHostsOf } from "./open.ts";
import { problemOf } from "./problem.ts";
import { seenOf } from "./seen.ts";

const aboutOf = ({ title, version, instructions, tools, leftOut }: McpSeen): McpAbout => ({
  title,
  version,
  instructions,
  tools: tools.map(({ name, title: called, description, hints }) => ({
    name,
    title: called,
    description,
    category: categoryOf({ name, ...hints }),
    isDangerousByName: isDangerousByName({ name, ...hints }),
  })),
  leftOut,
});

/** A person looks at it, so it gets the time it needs. */
const PATIENCE = "40 seconds";

/** What people do with MCP servers. */
export const makeMcpKeeper = Effect.fn("makeMcpKeeper")(function* () {
  const credentials = yield* Credentials;
  const connections = yield* Connections;
  const registry = yield* McpRegistry;
  const signIns = yield* McpSignIns;
  const servers = yield* McpServers;
  const tools = yield* McpTools;
  const toolSets = (yield* PluginRegistry).toolSets;
  const catalog = yield* Catalog;
  const machines = yield* Machines;
  // These alone: with all that there is came the scope of the server, and what is tried would run until that ends.
  const dialling = Effect.provideContext(
    Context.pick(
      Credentials,
      CredentialUses,
      McpInside,
    )(yield* Effect.context<Credentials | CredentialUses | McpInside>()),
  );

  const dropSignIn = ({ signIn }: McpServer) =>
    signIn._tag === "OAuth" && signIn.ref !== null ? credentials.remove(signIn.ref) : Effect.void;

  const checkCredential = Effect.fnUntraced(function* (ref: CredentialRef) {
    const found = (yield* credentials.list).find((credential) => credential.ref === ref);
    if (found === undefined) {
      return yield* new NotFound({ entity: "Credential", id: ref });
    }
    return isKey(found.kind)
      ? yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: "A key for signing or opening files can't be used to sign in to an MCP server",
        })
      : undefined;
  });

  /** Where it is, if that is an environment that is there, and can be given what it is to have. */
  const checkPlace = Effect.fnUntraced(function* (at: McpAt, zones: Zones = NO_ZONE) {
    const id = environmentOf(at);
    if (id === undefined) {
      return undefined;
    }
    const environment = yield* catalog.environment(id);
    if (!isInNone(zones) && !areBothSomewhere(zones, environment.zones)) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: `${environment.name} is in none of these zones, so no thread could use the server`,
      });
    }
    const given = at._tag === "Command" ? Object.values(at.credentials) : [];
    yield* Effect.forEach(given, checkCredential, { discard: true });
    return given.length > 0 && !(yield* machines.gives(environment)).includes("environment")
      ? yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: `Programs on ${environment.name} can't be given credentials`,
        })
      : environment;
  });

  /** What the choice comes to for a server. A sign-in stays only with the server it was made at. */
  const signInFor = Effect.fnUntraced(function* (choice: McpSignInChoice, at: McpAt, before?: McpServer) {
    if (choice._tag === "Credential") {
      yield* checkCredential(choice.ref);
    }
    if ((at._tag === "Command" && choice._tag !== "None") || (at._tag === "AddressThere" && choice._tag === "OAuth")) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail:
          at._tag === "Command"
            ? "A command is given its credentials in variables"
            : "This server runs in an environment, so its sign-in page can't be opened. Use a credential instead",
      });
    }
    return Match.valueTags(choice, {
      None: (none): McpSignIn => none,
      Credential: (credential): McpSignIn => credential,
      OAuth: (): McpSignIn => ({
        _tag: "OAuth",
        ref:
          before !== undefined && placeOf(before.at) === placeOf(at) && before.signIn._tag === "OAuth"
            ? before.signIn.ref
            : null,
      }),
    });
  });

  const checkName = Effect.fnUntraced(function* (name: McpServerName) {
    if (isOwnName(name)) {
      return yield* new Rejected({
        reason: { _tag: "NameTaken" },
        detail: "Loft calls itself so. Give the server another name",
      });
    }
    const plugin = yield* toolSets.ownerOf(name);
    return plugin === undefined
      ? undefined
      : yield* new Rejected({
          reason: { _tag: "NameTaken" },
          detail: `The plugin “${plugin}” has tools called ${name}. Give the server another name`,
        });
  });

  const save = Effect.fn("McpKeeper.save")(function* (name: McpServerName, { signIn, title, ...input }: SaveMcpServer) {
    const before = yield* registry.get(name);
    yield* checkPlace(input.at, input.zones);
    const next = yield* signInFor(signIn, input.at, before);
    const saved = yield* registry.save({ name, title: title?.trim() ?? before.title, ...input, signIn: next });
    if (next._tag !== "OAuth" || next.ref === null) {
      yield* dropSignIn(before);
    }
    if (next._tag === "Credential") {
      yield* signIns.goOn(name);
    }
    return saved;
  });

  return {
    list: registry.list,
    try: Effect.fn("McpKeeper.try")(function* ({ at, name, credential }: TryMcpServer, origin: string) {
      if (credential !== undefined) {
        yield* checkCredential(credential);
      }
      const server: McpServer = {
        name: name ?? McpServerName.make("new"),
        title: name ?? "new",
        at,
        signIn: credential === undefined ? { _tag: "None" } : { _tag: "Credential", ref: credential },
        zones: NO_ZONE,
      };
      const environment = yield* checkPlace(at);
      const seen = yield* Effect.gen(function* () {
        // A person waits for it, who has said where it is.
        yield* environment === undefined ? Effect.void : machines.use(environment);
        return yield* seenOf(yield* dialling(dialMcp(server)));
      }).pipe(
        Effect.catchTag("EnvironmentUnavailable", ({ message }) =>
          Effect.fail(new McpUnreachable({ reason: { _tag: "Network" }, detail: message })),
        ),
        Effect.scoped,
        Effect.result,
      );
      const failure = Result.isFailure(seen) ? seen.failure : undefined;
      const before = name === undefined ? null : yield* registry.needed({ name, at });
      const needed = failure === undefined ? before : failure._tag === "McpSignInNeeded" ? failure : null;
      const found =
        at._tag !== "Address" || needed === null || needed.reason === "Forbidden"
          ? null
          : yield* McpOAuth.findSignIn({
              serverUrl: at.url,
              needed,
              privateHosts: privateHostsOf(server),
              clientMetadataUrl: yield* signIns.documentUrl,
              // Then a token is all that can help, which the problem says already.
            }).pipe(Effect.orElseSucceed(() => null));
      return {
        problem: failure === undefined ? null : problemOf(server, failure),
        about: Result.isSuccess(seen) ? aboutOf(seen.success) : null,
        page: found === null ? null : { issuer: found.issuer, needsClient: found.needsClient },
        place: found === null ? null : ((yield* connections.placeOf(found.tokenUrl)) ?? null),
        scopes: [...new Set([needed?.scope, found?.scope, before?.scope].flatMap((scope) => scope?.split(" ") ?? []))],
        redirectUrl: `${origin}${CALLBACK}`,
      } satisfies McpTrial;
    }),
    create: Effect.fn("McpKeeper.create")(function* ({ level, signIn, ...input }: CreateMcpServer, newId?: string) {
      yield* checkName(input.name);
      yield* checkPlace(input.at, input.zones);
      const { title = input.name, ...server } = input;
      return yield* registry.create(
        { ...server, title: title.trim(), signIn: yield* signInFor(signIn, input.at) },
        { level },
        newId,
      );
    }),
    madeAs: registry.madeAs,
    save,
    /** For who has just signed in to a service for it. It must not be told to another server that is there by now. */
    signInWith: Effect.fn("McpKeeper.signInWith")(function* (
      { name, url }: { readonly name: McpServerName; readonly url: string },
      ref: CredentialRef,
    ) {
      const before = yield* registry.get(name);
      yield* checkCredential(ref);
      if (placeOf(before.at) === url && (yield* registry.setSignIn(before, { _tag: "Credential", ref }))) {
        yield* dropSignIn(before);
        yield* signIns.goOn(name);
      }
    }),
    remove: Effect.fn("McpKeeper.remove")(function* (name: McpServerName) {
      const server = yield* registry.get(name);
      yield* registry.remove(name);
      yield* dropSignIn(server);
    }),
    status: Effect.fn("McpKeeper.status")(function* (name: McpServerName) {
      const server = yield* registry.get(name);
      // A server that only has events is not asked for anything again on the connection that all share.
      yield* servers.renew(name);
      const { seen, problem } = yield* tools.ask(server, PATIENCE);
      return { problem, about: seen === null ? null : aboutOf(seen) } satisfies McpStatus;
    }),
  };
});
