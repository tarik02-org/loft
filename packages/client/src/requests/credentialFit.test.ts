import { MethodId, ServiceId } from "@loft/domain/Connection";
import type { Connection, Service } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import type { Credential } from "@loft/domain/Credential";
import type { CredentialAsk } from "@loft/domain/CredentialAsk";
import { ProjectId } from "@loft/domain/Project";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

import { bestOf, fitsOf, placeOf, serviceFor, whyNotIn } from "#/requests/credentialFit.ts";

const ask = (said: Partial<CredentialAsk>): CredentialAsk => ({
  _tag: "Credential",
  kind: "secret",
  purpose: "To publish",
  ...said,
});
const one = (name: string, description = "", kind: Credential["kind"] = "secret"): Credential => ({
  ref: CredentialRef.make(`loft/${name}`),
  kind,
  description,
  zones: NO_ZONE,
});
const forge: Service = {
  id: ServiceId.make("forge"),
  name: "Forge",
  address: "https://forge.example",
  isElsewhere: true,
  methods: [{ _tag: "Token", id: MethodId.make("token"), name: "Token", hint: "", page: null }],
};
const signedIn = (ref: string, address = forge.address): Connection => ({
  ref: CredentialRef.make(`loft/${ref}`),
  service: forge.id,
  address,
  method: MethodId.make("token"),
  login: null,
  problem: null,
  app: null,
  lacks: [],
});
const known = { services: [forge], connections: [signedIn("mine")], before: [] };
const best = (...of: Parameters<typeof fitsOf>) => bestOf(fitsOf(...of));
const refIn = (fit: ReturnType<typeof best>) => fit?.ref;

it("chooses what was given before, then a sign-in, then what is named so", () => {
  const credentials = [one("mine", "", "oauth"), one("forge-token"), one("other", "Reads the FORGE")];
  const wanted = ask({ service: "Forge" });
  const before = [CredentialRef.make("loft/other")];
  expect(refIn(best(wanted, { ...known, credentials, before }))).toBe("loft/other");
  expect(refIn(best(wanted, { ...known, credentials }))).toBe("loft/mine");
  expect(refIn(best(wanted, { ...known, credentials: credentials.slice(1, 2) }))).toBe("loft/forge-token");
  expect(best(wanted, { ...known, credentials })?.why).toBe("Signed in to Forge");
});

it("chooses none where several fit as well, or nothing does", () => {
  const credentials = [one("forge-token"), one("other", "Reads the forge"), one("bank")];
  expect(best(ask({ service: "Forge" }), { ...known, credentials })).toBeUndefined();
  // They are told apart from what does not fit all the same.
  expect(fitsOf(ask({ service: "Forge" }), { ...known, credentials }).map(({ ref }) => ref)).toEqual([
    "loft/forge-token",
    "loft/other",
  ]);
  expect(best(ask({ service: "Jira" }), { ...known, credentials })).toBeUndefined();
  // That there is only one says nothing of a token.
  expect(best(ask({}), { ...known, credentials: [one("bank")] })).toBeUndefined();
  expect(refIn(best(ask({ kind: "ssh" }), { ...known, credentials: [one("key", "", "ssh")] }))).toBe("loft/key");
});

it("does not choose the sign-in to one address for another, whatever that is called", () => {
  const credentials = [one("mine", "", "oauth")];
  const elsewhere = ask({ service: "Forge", address: "https://forge.stranger.example" });
  expect(fitsOf(elsewhere, { ...known, credentials })).toEqual([]);
  expect(placeOf(elsewhere)).toBe("Forge (forge.stranger.example)");
});

it("knows where one can sign in, also at a server of one's own", () => {
  const own = [signedIn("own", "https://git.acme.example")];
  const found = (said: Partial<CredentialAsk>) => serviceFor(ask(said), { services: [forge], connections: own })?.id;
  expect(found({ service: "forge" })).toBe("forge");
  expect(found({ address: "https://git.acme.example/a" })).toBe("forge");
  expect(found({ address: "https://git.other.example/a" })).toBeUndefined();
  expect(found({})).toBeUndefined();
});

it("offers one of a project in that and inside it, and nowhere else", () => {
  const [harbour, beside] = [{ id: ProjectId.make("harbour") }, { id: ProjectId.make("beside") }];
  const own = { ...one("db~1"), projectId: harbour.id };
  expect(whyNotIn(undefined, [harbour, { id: ProjectId.make("inside") }])(own)).toBeUndefined();
  expect(whyNotIn(undefined, [beside])(own)).toContain("another project");
});
