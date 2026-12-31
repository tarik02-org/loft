import { CredentialRef } from "@loft/domain/Credential";
import { expect, it } from "vite-plus/test";

import { filledIn, serversInFile } from "./serversInFile.ts";

const read = (servers: object) => serversInFile(JSON.stringify({ mcpServers: servers }), "/srv/tides");
const [REF] = [CredentialRef.make("loft/db")];

it("makes one line of a command, its arguments and its variables", () => {
  const [server] = read({
    db: {
      command: "npx",
      args: ["-y", "db server", "--url", "${DB_URL}", "it's", ""],
      env: { LEVEL: "debug", AT: "tcp://${HOST:-localhost}:1" },
    },
  });
  expect(server).toMatchObject({
    entry: "db",
    problem: null,
    isCommand: true,
    text: String.raw`LEVEL=debug AT=tcp://"${"${HOST}"}":1 npx -y 'db server' --url "${"${DB_URL}"}" 'it'\''s' ''`,
    wants: [
      { name: "HOST", usual: "localhost", takes: "any" },
      { name: "DB_URL", usual: null, takes: "any" },
    ],
  });
});

it("cannot be led out of a word by what stands in the file", () => {
  const [server] = read({ bad: { command: "echo", args: ["$(id)", "`id`", "a; id", "$HOME", 'x"${A}"$(id)'] } });
  expect(server?.text).toBe(`echo '$(id)' '\`id\`' 'a; id' '$HOME' 'x"'"\${A}"'"$(id)'`);
});

it("knows the folder, and how others write a variable", () => {
  const [server] = read({ a: { command: "${workspaceFolder}/serve", args: ["${env:TIDE}"] } });
  expect(server).toMatchObject({ text: '/srv/tides/serve "${TIDE}"', wants: [{ name: "TIDE" }] });
});

it("takes an address, with a token for its sign-in", () => {
  const [outside, inside] = read({
    docs: { type: "http", url: "https://${HOST:-docs.example}/mcp", headers: { Authorization: "Bearer ${TOKEN}" } },
    own: { url: "http://localhost:3000/mcp" },
  });
  expect(outside).toMatchObject({
    isCommand: false,
    text: "https://${HOST:-docs.example}/mcp",
    wants: [
      { name: "HOST", usual: "docs.example", takes: "text" },
      { name: "TOKEN", usual: null, takes: "credential" },
    ],
    how: { signIn: "TOKEN", isThere: false },
  });
  const how = outside?.how;
  expect(how?._tag === "Address" && [how.url({}), how.url({ HOST: "other.example" })]).toEqual([
    "https://docs.example/mcp",
    "https://other.example/mcp",
  ]);
  expect(inside).toMatchObject({ problem: null, how: { isThere: true } });
});

it("says of others why it does not take them", () => {
  const problems = read({
    sse: { type: "sse", url: "https://a.example" },
    header: { url: "https://a.example", headers: { "X-Key": "${KEY}" } },
    token: { url: "https://a.example", headers: { Authorization: "Bearer abc" } },
    input: { command: "a", args: ["${input:key}"] },
    both: { command: "a", url: "https://a.example" },
    none: {},
    odd: 5,
    name: { command: "a", env: { "A B": "1" } },
  }).map(({ problem }) => problem);
  expect(problems).toEqual([
    "It speaks sse, which Loft doesn't support.",
    "It wants the header X-Key, and Loft signs in with Authorization alone.",
    "It signs in with what stands in the file. Add it by hand, with a credential.",
    "It uses ${input:key}, which Loft doesn't support.",
    ...Array.from({ length: 3 }, () => "It needs either a command or an address."),
    "“A B” can't be the name of a variable.",
  ]);
});

it("finds nothing in what is no such file", () => {
  expect(["", "{", "[]", '{"servers": {}}', '{"mcpServers": []}'].map((text) => serversInFile(text, "/"))).toEqual([
    [],
    [],
    [],
    [],
    [],
  ]);
});

it("fills in what was chosen, else what is usual, and never what nobody has said", () => {
  const wants = [
    { name: "A", usual: null, takes: "any" },
    { name: "B", usual: "b", takes: "any" },
  ] as const;
  const secret = { _tag: "Credential", ref: REF } as const;
  expect(filledIn(wants, { A: secret })).toEqual({ variables: { B: "b" }, credentials: { A: REF } });
  expect(filledIn(wants, { A: { _tag: "Text", text: "" }, B: secret })).toEqual({
    variables: { A: "" },
    credentials: { B: REF },
  });
  expect(filledIn(wants, {})).toEqual({ missing: "A" });
  expect(filledIn([{ name: "A", usual: null, takes: "text" }], { A: secret })).toEqual({ missing: "A" });
});
