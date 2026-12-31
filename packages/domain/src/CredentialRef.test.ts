import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { credentialRefOf, isOfProject, plainNameOf, plainRef, refInProject } from "./Credential.ts";
import type { CredentialRef } from "./Credential.ts";
import { CredentialName } from "./Keychain.ts";
import { SaveMcpServer } from "./McpServer.ts";
import { ProjectId } from "./ProjectId.ts";
import { ALL_ZONES } from "./Zones.ts";

const isName = Schema.is(CredentialName);
const save = Schema.decodeUnknownResult(SaveMcpServer);
const own = refInProject("db", ProjectId.make("0198c0de-0000-7000-8000-00008f3a1c02"));

it("has a name in a project that nobody can enter, and is called the same everywhere", () => {
  expect(own).toBe("loft/db~8f3a1c02");
  expect([own, credentialRefOf("db")].map(isOfProject)).toEqual([true, false]);
  expect([plainRef(own), plainRef("loft/db"), plainNameOf(own)]).toEqual(["loft/db", "loft/db", "db"]);
  expect(isName("db~8f3a1c02")).toBe(false);
});

const server = (ref: CredentialRef) => ({
  at: { _tag: "Address", url: "https://tides.example/mcp", isPrivate: false },
  signIn: { _tag: "Credential", ref },
  zones: ALL_ZONES,
});
const program = (ref: CredentialRef) => ({
  at: {
    _tag: "Command",
    environmentId: "nimbus",
    command: "serve",
    folder: null,
    variables: {},
    credentials: { TOKEN: ref },
  },
  signIn: { _tag: "None" },
  zones: ALL_ZONES,
});

it("goes into nothing that is set up for whole zones", () => {
  const isTaken = [server, program].flatMap((of) =>
    [credentialRefOf("db"), own].map((ref) => Result.isSuccess(save(of(ref)))),
  );
  expect(isTaken).toEqual([true, false, true, false]);
});
