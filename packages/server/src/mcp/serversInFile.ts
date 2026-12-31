import type { CredentialRef } from "@loft/domain/Credential";
import type { FoundMcpServer, McpWanted } from "@loft/domain/McpFile";
import { nameIn } from "@loft/domain/limits";
import { VARIABLE_NAME } from "@loft/domain/McpServer";
import { isThisMachine } from "@loft/domain/networks";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { quoted } from "../environments/linkScript.ts";

/** What Claude Code and Cursor have in a project. Both write it in the same form. */
export const FILES = [".mcp.json", ".cursor/mcp.json"] as const;

const Texts = Schema.Record(Schema.String, Schema.String);
const Entry = Schema.Struct({
  type: Schema.optionalKey(Schema.String),
  command: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  env: Schema.optionalKey(Texts),
  url: Schema.optionalKey(Schema.String),
  headers: Schema.optionalKey(Texts),
});
const decodeEntry = Schema.decodeUnknownOption(Entry);
const decodeFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ mcpServers: Schema.Record(Schema.String, Schema.Json) })),
);
const isVariable: (name: string) => boolean = Schema.is(nameIn(VARIABLE_NAME));

type Want = FoundMcpServer["wants"][number];
/** Part of a text: as it is, or what stands for a variable. */
type Piece = string | { readonly name: string; readonly usual: string | null };

/** What is filled in with what somebody chose. */
interface Reached {
  readonly variables: Readonly<Record<string, string>>;
  readonly credentials: Readonly<Record<string, CredentialRef>>;
}
export type ReadHow =
  | { readonly _tag: "Command"; readonly command: string }
  /** `signIn` is the variable that the token comes from. */
  | {
      readonly _tag: "Address";
      readonly url: (values: Reached["variables"]) => string;
      readonly signIn: string | undefined;
      readonly isThere: boolean;
    };
export interface ReadServer extends Pick<FoundMcpServer, "text" | "isCommand" | "wants" | "problem"> {
  readonly entry: string;
  /** All that stands there, to tell whether it is still the same. */
  readonly raw: Schema.Json;
  readonly how: ReadHow | undefined;
}

/** `${NAME}`, `${NAME:-usual}`, and the same as Cursor writes it. The folder is known already. */
const pieceOf = (part: string, folder: string): Result.Result<Piece, string> => {
  if (!/^\$\{[^}]*\}$/.test(part)) {
    return Result.succeed(part);
  }
  const inner = part.slice(2, -1);
  if (inner === "workspaceFolder" || inner === "CLAUDE_PROJECT_DIR") {
    return Result.succeed(folder);
  }
  const [, name = "", usual = null] = /^(?:env:)?([^:]+?)(?::-(.*))?$/s.exec(inner) ?? [];
  return isVariable(name)
    ? Result.succeed({ name, usual })
    : Result.fail(`It uses ${part}, which Loft doesn't support.`);
};
const piecesOf = (text: string, folder: string): Result.Result<ReadonlyArray<Piece>, string> =>
  Result.all(
    text
      .split(/(\$\{[^}]*\})/)
      .filter((part) => part !== "")
      .map((part) => pieceOf(part, folder)),
  );

/** One word for Bash, which fills in the variables: so none of them is in the list of processes before it runs. */
const wordOf = (pieces: ReadonlyArray<Piece>): string =>
  pieces.length === 0
    ? "''"
    : pieces
        .map((piece) =>
          typeof piece === "string" ? (/^[\w@%+=:,./-]+$/.test(piece) ? piece : quoted(piece)) : `"$\{${piece.name}}"`,
        )
        .join("");

const wantsOf = (pieces: ReadonlyArray<Piece>, takes: Want["takes"]): ReadonlyArray<Want> =>
  pieces.flatMap((piece) => (typeof piece === "string" ? [] : [{ ...piece, takes }]));
/** Each name once. What one place says for it counts for all. */
const once = (all: ReadonlyArray<Want>): ReadonlyArray<Want> => {
  const byName = new Map<string, Want>();
  for (const want of all) {
    const before = byName.get(want.name);
    byName.set(want.name, before === undefined ? want : { ...before, usual: before.usual ?? want.usual });
  }
  return [...byName.values()];
};

type Read = Pick<ReadServer, "text" | "isCommand" | "wants" | "how">;

const readCommand = ({ command = "", args = [], env = {} }: typeof Entry.Type, folder: string) =>
  Result.gen(function* () {
    const words = yield* Result.all([command, ...args].map((word) => piecesOf(word, folder)));
    const odd = Object.keys(env).find((name) => !isVariable(name));
    if (odd !== undefined) {
      return yield* Result.fail(`“${odd}” can't be the name of a variable.`);
    }
    const given = Object.keys(env);
    const values = yield* Result.all(Object.values(env).map((value) => piecesOf(value, folder)));
    const line = [
      ...values.map((pieces, index) => `${given[index] ?? ""}=${wordOf(pieces)}`),
      ...words.map(wordOf),
    ].join(" ");
    const read: Read = {
      text: line,
      isCommand: true,
      wants: once([...values, ...words].flatMap((pieces) => wantsOf(pieces, "any"))),
      how: { _tag: "Command", command: line },
    };
    return read;
  });

/** The variable that `Bearer ${NAME}` takes its token from. */
const tokenIn = (headers: Readonly<Record<string, string>>, folder: string) =>
  Result.gen(function* () {
    const other = Object.keys(headers).find((name) => name.toLowerCase() !== "authorization");
    if (other !== undefined) {
      return yield* Result.fail(`It wants the header ${other}, and Loft signs in with Authorization alone.`);
    }
    const [value] = Object.values(headers);
    if (value === undefined) {
      return undefined;
    }
    const [scheme, variable, ...rest] = yield* piecesOf(value, folder);
    if (typeof scheme !== "string" || !/^bearer $/i.test(scheme) || typeof variable !== "object" || rest.length > 0) {
      return yield* Result.fail("It signs in with what stands in the file. Add it by hand, with a credential.");
    }
    const token: Want = { name: variable.name, usual: null, takes: "credential" };
    return token;
  });

const TYPES = new Set([undefined, "http", "streamable-http", "streamableHttp"]);
const readAddress = ({ type, url = "", headers = {} }: typeof Entry.Type, folder: string) =>
  Result.gen(function* () {
    if (!TYPES.has(type)) {
      return yield* Result.fail(`It speaks ${type ?? ""}, which Loft doesn't support.`);
    }
    const pieces = yield* piecesOf(url, folder);
    const token = yield* tokenIn(headers, folder);
    const filled = (values: Readonly<Record<string, string>>) =>
      pieces.map((piece) => (typeof piece === "string" ? piece : (values[piece.name] ?? piece.usual ?? ""))).join("");
    const read: Read = {
      text: url,
      isCommand: false,
      wants: once([...wantsOf(pieces, "text"), ...(token === undefined ? [] : [token])]),
      how: {
        _tag: "Address",
        url: filled,
        signIn: token?.name,
        isThere: isThisMachine(URL.parse(filled({}))?.hostname ?? ""),
      },
    };
    return read;
  });

const NOTHING_READ: Read = { text: "", isCommand: false, wants: [], how: undefined };

const readServer = (entry: string, raw: Schema.Json, folder: string): ReadServer => {
  const said = Option.getOrUndefined(decodeEntry(raw));
  if (said === undefined || (said.command === undefined) === (said.url === undefined)) {
    const problem = "It needs either a command or an address.";
    return { entry, raw, ...NOTHING_READ, problem };
  }
  return Result.match(said.command === undefined ? readAddress(said, folder) : readCommand(said, folder), {
    onSuccess: (read) => ({ entry, raw, ...read, problem: null }),
    onFailure: (problem) => ({ entry, raw, ...NOTHING_READ, text: said.command ?? said.url ?? "", problem }),
  });
};

/** The servers that a file names, by what it calls them. Nothing of one that is no such file. */
export const serversInFile = (content: string, folder: string): ReadonlyArray<ReadServer> =>
  Object.entries(Option.getOrUndefined(decodeFile(content))?.mcpServers ?? {}).map(([entry, raw]) =>
    readServer(entry, raw, folder),
  );

/** What is chosen, apart by what it is; or the first name that nothing is said for. */
export const filledIn = (
  wants: ReadonlyArray<Want>,
  values: Readonly<Record<string, McpWanted>>,
): Reached | { readonly missing: string } => {
  const variables: Record<string, string> = {};
  const credentials: Record<string, CredentialRef> = {};
  for (const { name, usual, takes } of wants) {
    const value = values[name];
    if (value?._tag === "Credential" && takes !== "text") {
      credentials[name] = value.ref;
    } else if (value?._tag === "Text" && takes !== "credential") {
      variables[name] = value.text;
    } else if (value === undefined && usual !== null) {
      variables[name] = usual;
    } else {
      return { missing: name };
    }
  }
  return { variables, credentials };
};
