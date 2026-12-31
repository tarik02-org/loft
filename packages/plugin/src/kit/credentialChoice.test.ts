import * as Effect from "effect/Effect";
import { MethodId, ServiceId } from "@loft/domain/Connection";
import type { Connection } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import type { Credential, CredentialKind } from "@loft/domain/Credential";
import { describe, expect, it } from "@effect/vitest";

import { newCredentialName, madeFor, offeredOf, otherKind } from "./credentialChoice.ts";
import { notDone } from "../client/NotDone.ts";
import { failureOf } from "@loft/domain/testing/forFile";
import { NO_ZONE } from "@loft/domain/Zones";

const credential = (name: string, kind: CredentialKind, description = ""): Credential => ({
  ref: CredentialRef.make(`loft/${name}`),
  kind,
  description,
  zones: NO_ZONE,
});
const OCTOCAT: Connection = {
  ref: CredentialRef.make("loft/github.com-octocat"),
  service: ServiceId.make("github"),
  address: "https://github.com",
  method: MethodId.make("page"),
  login: "octocat",
  problem: null,
  app: null,
  lacks: [],
};
const all = [
  credential("zeta-bucket", "login"),
  credential("deploy", "ssh"),
  credential("archive", "login", "Nightly backups"),
  credential("tracker-token", "secret"),
  credential("github.com-octocat", "oauth"),
  credential("mcp-notes", "oauth"),
];
const connections = { connections: [OCTOCAT] };
const offered = (words: string, kinds: ReadonlyArray<CredentialKind>) =>
  offeredOf(all, {
    words,
    titleOf: ({ ref }) => (ref === OCTOCAT.ref ? "octocat on github.com" : ref.slice("loft/".length)),
    whyNot: otherKind(kinds, connections),
  }).map(({ title, why }) => (why === undefined ? title : `${title}: ${why}`));

describe("what is offered", () => {
  it("is only what fits, by name, while nobody searches", () => {
    expect(offered("", ["login"])).toEqual(["archive", "zeta-bucket"]);
    expect(offered("  ", ["secret", "login", "oauth"])).toEqual([
      "archive",
      "octocat on github.com",
      "tracker-token",
      "zeta-bucket",
    ]);
  });

  it("is found by its words, whatever their order, and by what it is for", () => {
    expect(offered("BUCKET zeta", ["login"])).toEqual(["zeta-bucket"]);
    expect(offered("backups", ["login"])).toEqual(["archive"]);
    expect(offered("octocat", ["secret", "oauth"])).toEqual(["octocat on github.com"]);
  });

  it("says why one that somebody looks for by its name does not fit, after those that do", () => {
    expect(offered("deploy", ["login"])).toEqual(["deploy: SSH key, not a login"]);
    expect(offered("deploy", ["secret", "login", "oauth"])).toEqual(["deploy: SSH key, not a token or a login"]);
    expect(offered("archive", ["ssh"])).toEqual(["archive: Login, not an SSH key"]);
    expect(offered("a", ["ssh"])[0]).toBe("archive: Login, not an SSH key");
    expect(offered("e", ["ssh"])[0]).toBe("deploy");
  });

  it("never has the token of an MCP server, which is good only there", () => {
    expect(offered("mcp-notes", ["secret", "login", "oauth"])).toEqual([
      "mcp-notes: This OAuth token only works at the service it is from",
    ]);
  });
});

describe("the name of a new one", () => {
  const taken = new Set(["notes-key", "notes-key-2"]);

  it("is made of what it is for, as names may be", () => {
    expect(newCredentialName("My Bucket (EU)-access-key", taken)).toBe("my-bucket-eu-access-key");
    expect(newCredentialName("--Заметки", taken)).toBe("credential");
    expect(newCredentialName("x".repeat(200), taken)).toMatch(/^x{1,100}$/);
  });

  it("is not one that is taken", () => {
    expect(newCredentialName("notes-key", taken)).toBe("notes-key-3");
  });
});

const keychain = () => {
  const kept = new Set<CredentialRef>();
  const ref = CredentialRef.make("loft/new");
  return {
    kept,
    make: Effect.sync(() => {
      kept.add(ref);
      return ref;
    }),
    remove: (gone: CredentialRef) => Effect.sync(() => kept.delete(gone)),
  };
};
const refused = () => notDone("The bucket does not answer");

describe("one that is made for something", () => {
  it.live("stays when that is saved", () =>
    Effect.gen(function* () {
      const { kept, ...hands } = keychain();
      expect(yield* madeFor({ ...hands, use: (ref) => Effect.succeed(`saved with ${ref}`) })).toBe(
        "saved with loft/new",
      );
      expect([...kept]).toEqual(["loft/new"]);
    }),
  );

  it.live("is gone when that is refused, and the refusal is what is heard", () =>
    Effect.gen(function* () {
      const { kept, ...hands } = keychain();
      expect(yield* failureOf(madeFor({ ...hands, use: refused }))).toContain("The bucket does not answer");
      expect([...kept]).toEqual([]);
      expect(yield* failureOf(madeFor({ ...hands, remove: () => notDone("In use"), use: refused }))).toContain(
        "The bucket does not answer",
      );
    }),
  );
});
