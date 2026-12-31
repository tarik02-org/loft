import * as JsonText from "@loft/utils/JsonText";
import * as Schema from "effect/Schema";

import { Category } from "./Category.ts";
import { CredentialRef, isOfProject, SharedCredentialRef } from "./Credential.ts";
import { EnvironmentId } from "./Environment.ts";
import { Level } from "./Equipment.ts";
import { nameIn, slugOf } from "./limits.ts";
import type { NameShape } from "./limits.ts";
import { isThisMachine } from "./networks.ts";
import { fromShell } from "./wayBack.ts";
import { Zones } from "./Zones.ts";

export const MCP_SERVER_NAME = slugOf(31);
/** How settings, rules and agents name a server: the person's own word for it, never what the server calls itself. */
export const McpServerName = nameIn(MCP_SERVER_NAME).pipe(Schema.brand("McpServerName"));
export type McpServerName = typeof McpServerName.Type;

/** How long a title may be. */
export const MCP_TITLE_LENGTH = 80;
const McpServerTitle = Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(MCP_TITLE_LENGTH));

/** What rules call the servers that agents connect for their own thread, which are never taken for one of a person. */
export const THREAD_SET = "thread";
/** What rules and agents call Loft itself and those, so no server may have it: its tools would pass for others. */
export const isOwnName = (name: string): boolean => ["loft", THREAD_SET].includes(name.toLowerCase());

export const McpSignIn = Schema.Union([
  Schema.TaggedStruct("None", {}),
  /** A token, or a name with a password, sent with each request. */
  Schema.TaggedStruct("Credential", { ref: CredentialRef }),
  /** A person signs in on the server's page, and Loft renews what it gets. None while nobody has signed in. */
  Schema.TaggedStruct("OAuth", { ref: Schema.NullOr(CredentialRef) }),
]);
export type McpSignIn = typeof McpSignIn.Type;

/** What a variable of a program may be called. */
export const VARIABLE_NAME: NameShape = {
  pattern: "[A-Za-z_][A-Za-z0-9_]*",
  maxLength: 200,
  title: "Letters, digits and underscores",
};
const VariableName = nameIn(VARIABLE_NAME);

const Url = Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/));

/** How Loft reaches a server. */
export const McpAt = Schema.Union([
  Schema.TaggedStruct("Address", {
    url: Url,
    /** Whether it may be, and may send us to, an address in a private network. */
    isPrivate: Schema.Boolean,
  }),
  /** Where only programs of an environment reach it, such as `http://localhost:3000/mcp`. */
  Schema.TaggedStruct("AddressThere", {
    environmentId: EnvironmentId,
    url: Url.check(
      Schema.makeFilter((url) => isThisMachine(URL.parse(url)?.hostname ?? "") || "Its host has to be localhost"),
    ),
  }),
  /** A program that Loft starts in an environment, and speaks with over its input and output. */
  Schema.TaggedStruct("Command", {
    environmentId: EnvironmentId,
    /** For Bash, as the commands of agents are. */
    command: Schema.String.check(Schema.isPattern(/\S/)),
    /** None for where the commands of a thread begin. */
    folder: Schema.NullOr(Schema.NonEmptyString),
    variables: Schema.Record(VariableName, Schema.String),
    /** More of its variables, by the credentials that they are filled from. */
    credentials: Schema.Record(VariableName, CredentialRef),
  }),
]);
export type McpAt = typeof McpAt.Type;

export const atAddress = (url: string, isPrivate = false): McpAt => ({ _tag: "Address", url, isPrivate });

/** Where it is, if that is an environment. */
export const environmentOf = (at: McpAt): EnvironmentId | undefined =>
  at._tag === "Address" ? undefined : at.environmentId;

/** In one order, as a database has them in its own. */
const listed = (record: Readonly<Record<string, string>>) =>
  Object.entries(record).toSorted(([one], [other]) => (one < other ? -1 : 1));

/** The same for the same server: what it said once holds for no other. */
export const placeOf = (at: McpAt): string => {
  switch (at._tag) {
    case "Address":
      return at.url;
    case "AddressThere":
      return `${at.environmentId} ${at.url}`;
    case "Command": {
      const { environmentId, command, folder, variables, credentials } = at;
      return JsonText.of([environmentId, command, folder, listed(variables), listed(credentials)]);
    }
  }
};

/** An MCP server that the person added. Whether a thread uses it is said by the settings (`equipment`). */
export const McpServer = Schema.Struct({
  name: McpServerName,
  /** What people call it, in any words. It may change, and nothing goes by it. */
  title: Schema.String,
  at: McpAt,
  /** With what is sent in requests. A command has its credentials in variables, and none here. */
  signIn: McpSignIn,
  /** The zones whose threads may use it. */
  zones: Zones,
});
export type McpServer = typeof McpServer.Type;

/** How a person says a server is signed in to. What a sign-in on its page gave is the server's to keep. */
export const McpSignInChoice = Schema.Union([
  Schema.TaggedStruct("None", {}),
  Schema.TaggedStruct("Credential", { ref: SharedCredentialRef }),
  Schema.TaggedStruct("OAuth", {}),
]);
export type McpSignInChoice = typeof McpSignInChoice.Type;

/** Its name stays: settings and rules go by it. */
export const SaveMcpServer = Schema.Struct({
  /** Without one it stays as it was, and a new server is called by its name. */
  title: Schema.optionalKey(McpServerTitle),
  at: McpAt.check(
    Schema.makeFilter(
      (at) =>
        at._tag !== "Command" ||
        !Object.values(at.credentials).some(isOfProject) ||
        "A credential of one project cannot be given to a server for whole zones",
    ),
  ),
  signIn: McpSignInChoice,
  zones: Zones,
});
export type SaveMcpServer = typeof SaveMcpServer.Type;

export const CreateMcpServer = Schema.Struct({
  name: McpServerName,
  ...SaveMcpServer.fields,
  /** What the general settings say of it; nothing to have it follow the default. */
  level: Schema.NullOr(Level),
});
export type CreateMcpServer = typeof CreateMcpServer.Type;

/** Why a server cannot be used, or not to all it could be. */
export const McpProblem = Schema.Struct({
  kind: Schema.Literals([
    /** Nobody is signed in, or the sign-in is over. */
    "SignIn",
    /** The sign-in there is does not reach as far as something that was tried. */
    "Scope",
    /** It denies access, whoever signs in. */
    "Forbidden",
    /** Its address is in a private network, and nobody said that it may be. */
    "Private",
    "Unreachable",
    /** It answers, but not as an MCP server should. */
    "Broken",
    /** A plugin has tools under its name. */
    "Name",
  ]),
  /** What to tell people and agents. */
  text: Schema.String,
});
export type McpProblem = typeof McpProblem.Type;

/** What a server says of itself, as people see it. */
export const McpAbout = Schema.Struct({
  title: Schema.String,
  version: Schema.String,
  instructions: Schema.String,
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      title: Schema.String,
      description: Schema.String,
      category: Category,
      /** Its server does not say so. */
      isDangerousByName: Schema.Boolean,
    }),
  ),
  /** Tools that agents do not get: their names hide something or are there twice, or they are too large. */
  leftOut: Schema.Array(Schema.String),
});
export type McpAbout = typeof McpAbout.Type;

/** How a server does now. What it said last stays known while it is away. */
export const McpStatus = Schema.Struct({
  problem: Schema.NullOr(McpProblem),
  about: Schema.NullOr(McpAbout),
});
export type McpStatus = typeof McpStatus.Type;

/** A client that a person registered with the authorization server by hand. */
export const McpClient = Schema.Struct({ id: Schema.NonEmptyString, secret: Schema.NullOr(Schema.NonEmptyString) });
export type McpClient = typeof McpClient.Type;

export const StartMcpSignIn = Schema.Struct({ client: Schema.NullOr(McpClient), ...fromShell });
export type StartMcpSignIn = typeof StartMcpSignIn.Type;

/** The person has to register a client by hand, and to say which. */
export class McpClientNeeded extends Schema.TaggedError<McpClientNeeded>()(
  "McpClientNeeded",
  { redirectUrl: Schema.String },
  { httpApiStatus: 409 },
) {
  override get message(): string {
    return `This server lets in only clients that were registered with it. Register one with the address ${this.redirectUrl}`;
  }
}

/** What the settings' address says after a sign-in: how it went, for the server that `mcp` names. */
export const McpSignInEnd = Schema.Literals(["done", "denied", "failed", "unknown"]);
export type McpSignInEnd = typeof McpSignInEnd.Type;
