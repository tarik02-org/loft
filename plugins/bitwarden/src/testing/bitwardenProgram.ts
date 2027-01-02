import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

interface Item {
  readonly id: string;
  readonly name: string;
  readonly folderId: string | null;
  readonly collectionIds?: ReadonlyArray<string>;
  readonly type?: number;
  readonly reprompt?: number;
  readonly notes?: string;
  /** Those of the type 1 are hidden. */
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly value: string; readonly type: number }>;
  readonly sshKey?: { readonly privateKey: string; readonly publicKey: string; readonly keyFingerprint: string };
  readonly login?: {
    readonly username: string;
    readonly password: string;
    readonly totp: string | null;
    readonly fido2Credentials?: ReadonlyArray<Readonly<Record<string, string>> | string>;
    readonly uris: ReadonlyArray<{ readonly uri: string; readonly match: number | null }>;
  };
}
export interface Account {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly password: string;
  readonly folders: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly collections?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly items: ReadonlyArray<Item>;
}

/**
 * Stands in for Bitwarden's program, as far as Loft uses that. What the server at Bitwarden has is in `account.json` beside
 * it; what the program has of it is in its own folder, and is only as new as the last time that it looked.
 */
const PROGRAM = `#!/usr/bin/env node
const fs = require("node:fs"), http = require("node:http"), path = require("node:path");
const account = () => JSON.parse(fs.readFileSync(path.join(__dirname, "account.json"), "utf8"));
const own = path.join(process.env.BITWARDENCLI_APPDATA_DIR, "data.json");
const [command, ...args] = process.argv.slice(2);
const fail = (words) => { console.error(words); process.exit(1); };
if (command === "config") {
  fs.writeFileSync(own, JSON.stringify({ server: args[1] }));
} else if (command === "login") {
  const { clientId, clientSecret, items, folders } = account();
  if (process.env.BW_CLIENTID !== clientId || process.env.BW_CLIENTSECRET !== clientSecret) fail("client_id or client_secret is incorrect. Try again.");
  fs.writeFileSync(own, JSON.stringify({ ...JSON.parse(fs.readFileSync(own, "utf8")), items, folders }));
} else {
  const session = () => "session of " + account().password;
  let isOpen = process.env.BW_SESSION === session();
  const here = () => JSON.parse(fs.readFileSync(own, "utf8"));
  const answer = (method, url, body) => {
    if (url.pathname === "/status") return { template: { userEmail: "mira@harbour.example" } };
    if (url.pathname === "/unlock") {
      if (body.password !== account().password) throw new Error("Cryptography error, The decryption operation failed");
      isOpen = true;
      return { raw: session() };
    }
    if (!isOpen) throw new Error("Vault is locked.");
    if (url.pathname === "/sync") { const { items, folders } = account(); fs.writeFileSync(own, JSON.stringify({ ...here(), items, folders })); return null; }
    if (url.pathname === "/list/object/folders") return { data: [...here().folders, { id: null, name: "No Folder" }] };
    if (url.pathname === "/list/object/collections") return { data: account().collections ?? [] };
    const folder = url.searchParams.get("folderid");
    if (folder !== null && !here().folders.some((one) => one.id === folder)) throw new Error("Not found.");
    if (url.pathname === "/list/object/items") return { data: here().items.filter((one) => folder === null || one.folderId === folder) };
    // What is written goes to the server at once.
    const write = (items) => { fs.writeFileSync(path.join(__dirname, "account.json"), JSON.stringify({ ...account(), items })); fs.writeFileSync(own, JSON.stringify({ ...here(), items })); };
    if (url.pathname === "/object/item") { const made = { ...body, id: "made-" + here().items.length }; write([...here().items, made]); return made; }
    const [, , kind, id] = url.pathname.split("/");
    const item = here().items.find((one) => one.id === id);
    if (item === undefined) throw new Error("Not found.");
    if (method === "PUT") { write(here().items.map((one) => (one.id === id ? body : one))); return body; }
    return kind === "totp" ? { data: "482107" } : item;
  };
  http.createServer((request, response) => {
    if (request.headers.host !== "localhost:8087") return response.writeHead(403).end();
    let text = "";
    request.on("data", (chunk) => { text += chunk; }).on("end", () => {
      let said;
      try { said = { success: true, data: answer(request.method, new URL(request.url, "http://localhost"), text === "" ? undefined : JSON.parse(text)) }; }
      catch (error) { said = { success: false, message: error.message }; }
      response.writeHead(said.success ? 200 : 400, { "content-type": "application/json" }).end(JSON.stringify(said));
    });
  }).listen(args[1].slice("unix://".length));
}
`;

const decodeItems = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      items: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
          folderId: Schema.NullOr(Schema.String),
          type: Schema.optionalKey(Schema.Int),
          notes: Schema.optionalKey(Schema.NullOr(Schema.String)),
          sshKey: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
          login: Schema.optionalKey(
            Schema.Struct({
              username: Schema.String,
              password: Schema.String,
              totp: Schema.NullOr(Schema.String),
              uris: Schema.Array(Schema.Struct({ uri: Schema.String, match: Schema.NullOr(Schema.Int) })),
              fido2Credentials: Schema.optionalKey(
                Schema.Array(Schema.Union([Schema.Record(Schema.String, Schema.String), Schema.String])),
              ),
            }),
          ),
        }),
      ),
    }),
  ),
);
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** Writes it into a folder, and says how to change what the account has at Bitwarden. */
export const writeBitwarden = Effect.fnUntraced(function* (folder: string, account: Account) {
  const fs = yield* FileSystem.FileSystem;
  const save = (next: Account) => fs.writeFileString(`${folder}/account.json`, encode(next));
  yield* fs.writeFileString(`${folder}/bw`, PROGRAM, { mode: 0o755 });
  yield* save(account);
  const items = Effect.map(fs.readFileString(`${folder}/account.json`), (text) => decodeItems(text).items);
  return { path: `${folder}/bw`, save, items };
});
