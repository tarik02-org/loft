import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { PluginActionKind } from "./Access.ts";
import { CredentialRef } from "./Credential.ts";
import type { KeyUse } from "./KeyUse.ts";
import { BUILT_IN, levelNamed, sayingOf } from "./Level.ts";
import type { LevelId } from "./LevelId.ts";
import { BASICS, chainOf, isMeantFor, keyChain, Line, wordOf } from "./Permission.ts";
import type { Chain, Saying, Thing, Word } from "./Permission.ts";

const said = (name: string, ...lines: ReadonlyArray<readonly [Thing, Word]>): Saying => ({
  by: { kind: "policy", name },
  lines: lines.map(([thing, word]) => ({ thing, word })),
});
const tool = (name: string, category: "read" | "write" | "dangerous" = "write") =>
  chainOf({ kind: "tool.call", target: name }, { tool: name, category });
const word = (chain: Chain, ...places: ReadonlyArray<ReadonlyArray<Saying>>) =>
  wordOf(chain, [[BASICS], ...places])?.word;

const isLine = Schema.is(Line);
const WRITES: Thing = { _tag: "Tools", category: "write" };
const ON_TRACKER: Thing = { _tag: "Set", set: "tracker" };
const CREATE: Thing = { _tag: "Tool", tool: "tracker/create_issue" };
const create = tool("tracker/create_issue");

describe("what is usual", () => {
  it("allows what reads and writes, and asks for what is dangerous", () => {
    expect([tool("t/list", "read"), create, tool("t/delete", "dangerous")].map((one) => word(one))).toEqual([
      "allow",
      "allow",
      "ask",
    ]);
  });

  it("asks before something is brought in, before a new project and before credentials, but not for commits", () => {
    const asks = [
      chainOf({ kind: "environment.attach", target: "prod" }),
      chainOf({ kind: "equipment.take", target: "mcp/tracker" }),
      chainOf({ kind: "project.start", target: "Harbour" }),
      chainOf({ kind: "credential.use", target: "loft/key" }),
      chainOf({ kind: "credential.reveal", target: "loft/key" }),
    ];
    expect(asks.map((one) => word(one))).toEqual(["ask", "ask", "ask", "ask", "ask"]);
    expect(word(chainOf({ kind: "thread.start", target: "Harbour" }))).toBe("allow");
  });
});

describe("which word counts", () => {
  it("takes a soft word from the nearest place that has one", () => {
    const far = said("far", [WRITES, "ask"]);
    const near = said("near", [WRITES, "allow"]);
    expect(word(create, [far], [near])).toBe("allow");
    expect(word(create, [near], [far])).toBe("ask");
    // Also where the farther one speaks of it more exactly.
    expect(word(create, [said("far", [CREATE, "ask"])], [near])).toBe("allow");
    expect(word(create, [far], [said("silent", [{ _tag: "Tools", category: "read" }, "allow"])])).toBe("ask");
  });

  it("takes the line of one place that speaks of it most exactly, and of two such the stricter", () => {
    expect(word(create, [said("one", [WRITES, "ask"], [CREATE, "allow"])])).toBe("allow");
    expect(word(create, [said("one", [ON_TRACKER, "ask"], [WRITES, "allow"])])).toBe("ask");
    expect(word(create, [said("one", [CREATE, "allow"]), said("other", [CREATE, "ask"])])).toBe("ask");
  });

  it("lets nothing loosen a hard word, wherever it is said", () => {
    const always = said("Production", [WRITES, "always"]);
    const allowed = said("near", [CREATE, "allow"]);
    expect(wordOf(create, [[always], [allowed]])).toMatchObject({ word: "always", by: { name: "Production" } });
    expect(word(create, [always], [said("near", [CREATE, "never"])])).toBe("never");
    expect(word(create, [said("far", [CREATE, "never"])], [always])).toBe("never");
  });

  it("knows a leave for one target from one for the whole tool", () => {
    const open = { tool: "aperture/open_port", category: "dangerous" } as const;
    const port = (target: string) => chainOf({ kind: PluginActionKind.make("aperture.open-port"), target }, open);
    const one = said("hand", [{ _tag: "Tool", tool: "aperture/open_port", target: "studio:5173" }, "allow"]);
    expect([word(port("studio:5173"), [one]), word(port("studio:22"), [one])]).toEqual(["allow", "ask"]);
    expect(word(port("studio:22"), [said("hand", [{ _tag: "Tool", tool: "aperture/open_port" }, "allow"])])).toBe(
      "allow",
    );
  });
});

const from = (template: string) => chainOf({ kind: "environment.create", target: template });
/** What comes of one line for two templates, and for something else that is brought in. */
const comesOf = (...line: readonly [Thing, Word]) =>
  [from("node"), from("rust"), chainOf({ kind: "equipment.take", target: "mcp/tracker" })].map((one) =>
    word(one, [said("one", line)]),
  );
describe("new sandboxes", () => {
  const NODE: Thing = { _tag: "Own", what: "bring", target: "template/node" };
  const ALL: Thing = { _tag: "Own", what: "bring", target: "template/*" };
  const BRING: Thing = { _tag: "Own", what: "bring" };

  it("are made without asking, unless a policy says so of one template, of all, or of all that is brought in", () => {
    const [node, rust] = [from("node"), from("rust")];
    expect([word(node), word(rust)]).toEqual(["allow", "allow"]);
    expect(comesOf(NODE, "ask")).toEqual(["ask", "allow", "ask"]);
    expect(comesOf(ALL, "ask")).toEqual(["ask", "ask", "ask"]);
    expect(comesOf(BRING, "ask")).toEqual(["ask", "ask", "ask"]);
  });

  it("may be allowed again nearer, and nothing else is brought in by that", () => {
    const careful = [said("Careful", [BRING, "ask"])];
    const allowed = [said("near", [ALL, "allow"])];
    expect(word(from("node"), careful, allowed)).toBe("allow");
    expect(comesOf(ALL, "allow")).toEqual(["allow", "allow", "ask"]);
  });

  it("goes by the nearer word: of one template before all, and of all before equipment", () => {
    const place = [said("one", [BRING, "allow"], [ALL, "ask"], [NODE, "allow"])];
    expect([from("node"), from("rust")].map((one) => word(one, place))).toEqual(["allow", "ask"]);
  });
});

describe("what people have put into groups", () => {
  const run = { tool: "ssh/run", category: "dangerous" } as const;
  const on = (target: string, group?: string) =>
    chainOf({ kind: PluginActionKind.make("ssh.run"), target }, { ...run, group });
  const RUN: Thing = { _tag: "Tool", tool: "ssh/run" };
  const PRODUCTION: Thing = { ...RUN, group: "Production" };
  const WEB: Thing = { ...RUN, target: "web-1" };

  it("is spoken of between the one and the tool", () => {
    const place = [said("one", [RUN, "ask"], [PRODUCTION, "allow"])];
    expect([on("web-1", "Production"), on("nas", "Home"), on("router")].map((one) => word(one, place))).toEqual([
      "allow",
      "ask",
      "ask",
    ]);
    expect(word(on("web-1", "Production"), [said("one", [PRODUCTION, "ask"], [WEB, "allow"])])).toBe("allow");
  });

  it("is not loosened by what is said of the one in it", () => {
    const never = said("Production", [PRODUCTION, "never"]);
    expect(word(on("web-1", "Production"), [never], [said("near", [WEB, "allow"])])).toBe("never");
    expect(word(on("nas", "Home"), [never], [said("near", [RUN, "allow"])])).toBe("allow");
  });

  it("is no group and one of it at once", () => {
    expect([PRODUCTION, WEB, { ...WEB, group: "Production" }].map((thing) => isLine({ thing, word: "ask" }))).toEqual([
      true,
      true,
      false,
    ]);
  });
});

const ref = CredentialRef.make("loft/github-key");
const signIn = (more: Partial<Extract<KeyUse, { readonly _tag: "SignIn" }>> = {}): KeyUse => ({
  _tag: "SignIn",
  user: "git",
  host: "github.com",
  hostKey: "SHA256:abc",
  via: [],
  ...more,
});
const used = (use: KeyUse, ...lines: ReadonlyArray<readonly [Thing, Word]>) => {
  const found = wordOf(keyChain(ref, use), [[BASICS], [said("one", ...lines)]]);
  return found?.word === "allow" && !isMeantFor(use, found) ? "ask" : found?.word;
};

describe("keys", () => {
  const commit: KeyUse = { _tag: "Signature", namespace: "git", via: [] };

  it("asks for signing in and for files, and not for commits", () => {
    expect([signIn(), { ...commit, namespace: "file" }, commit].map((use) => used(use))).toEqual([
      "ask",
      "ask",
      "allow",
    ]);
  });

  it("goes by what is said of one place, then of a role, then of the key, then of all that a store has", () => {
    const at: Thing = { _tag: "Credential", ref, place: "git@github.com" };
    const role: Thing = { _tag: "Credential", ref, role: "signIn" };
    const all: Thing = { _tag: "Credential", ref: CredentialRef.make("loft/*") };
    expect(used(signIn(), [at, "allow"], [role, "ask"])).toBe("allow");
    expect(used(signIn({ host: "gitlab.com" }), [at, "allow"], [role, "ask"])).toBe("ask");
    expect(used(signIn(), [role, "allow"], [{ _tag: "Credential", ref }, "ask"])).toBe("allow");
    expect(used(signIn(), [{ _tag: "Credential", ref }, "ask"], [all, "allow"])).toBe("ask");
    expect(used(signIn(), [all, "never"], [at, "allow"])).toBe("never");
  });

  it("asks about a host that nobody knows, or that asks through another, unless the leave names just that", () => {
    const allowed: readonly [Thing, Word] = [{ _tag: "Credential", ref }, "allow"];
    const strangers = [signIn({ host: null }), signIn({ host: null, hostKey: null }), signIn({ via: ["nas.home"] })];
    expect(strangers.map((use) => used(use, allowed))).toEqual(["ask", "ask", "ask"]);
    expect(used({ ...commit, via: ["nas.home"] })).toBe("ask");
    expect(used(signIn({ host: null }), [{ _tag: "Credential", ref, place: "git@SHA256:abc" }, "allow"])).toBe("allow");
  });
});

describe("the levels that came with Loft", () => {
  const ACTS = {
    read: tool("tracker/list", "read"),
    write: create,
    dangerous: tool("tracker/delete", "dangerous"),
    command: chainOf({ kind: "command.run", target: "studio" }),
    change: chainOf({ kind: "file.write", target: "studio" }),
    look: chainOf({ kind: "file.read", target: "studio" }),
    computer: [{ _tag: "Own", what: "computers" }] as const,
    bring: chainOf({ kind: "equipment.take", target: "mcp/tracker" }),
    thread: chainOf({ kind: "thread.tell", target: "Harbour" }),
    credential: chainOf({ kind: "credential.use", target: "loft/key" }),
  };
  const at = (id: LevelId) => Object.values(ACTS).map((chain) => word(chain, [sayingOf(levelNamed([], id))]));

  it("say what the owner agreed to", () => {
    expect(BUILT_IN.map(({ name }) => name)).toEqual([
      "Read only",
      "Ask first",
      "Colleague",
      "Standard",
      "Full access",
    ]);
    // In the order of `ACTS`.
    expect(at("read")).toEqual([
      "allow",
      "never",
      "never",
      "sandbox",
      "never",
      "allow",
      "allow",
      "never",
      "never",
      "never",
    ]);
    expect(at("ask")).toEqual(["ask", "ask", "ask", "ask", "ask", "allow", "ask", "ask", "ask", "ask"]);
    expect(at("colleague")).toEqual(["ask", "ask", "ask", "allow", "allow", "allow", "ask", "ask", "allow", "ask"]);
    expect(at("work")).toEqual(["allow", "allow", "ask", "allow", "allow", "allow", "allow", "ask", "allow", "ask"]);
    expect(new Set(at("full"))).toEqual(new Set(["allow"]));
  });

  it("have one tool asked about where that is said beside them, which no policy loosens and one may forbid", () => {
    const read = { ...levelNamed([], "read"), asks: ["tracker/create_issue"] };
    const [other] = [tool("tracker/close_issue", "write")];
    const allows = said("Quick", [WRITES, "allow"]);
    const forbids = said("Careful", [WRITES, "never"]);
    expect([
      word(create, [sayingOf(read)]),
      word(other, [sayingOf(read)]),
      word(create, [allows], [sayingOf(read)]),
      word(create, [forbids], [sayingOf(read)]),
    ]).toEqual(["ask", "never", "ask", "never"]);
  });

  it("are nearer than policies, but for hard words", () => {
    const careful = said("Careful", [WRITES, "ask"]);
    const production = said("Production", [WRITES, "always"]);
    const full = [sayingOf(levelNamed([], "full"))];
    expect([word(create, [careful], full), word(create, [production], full)]).toEqual(["allow", "always"]);
  });
});

it("takes a sandbox for commands alone", () => {
  expect(isLine({ thing: { _tag: "Own", what: "commands" }, word: "sandbox" })).toBe(true);
  expect(isLine({ thing: WRITES, word: "sandbox" })).toBe(false);
});

it("asks separately to search, read, send outside the family and escalate, unless a place says otherwise", () => {
  const full = sayingOf(levelNamed([], "full"));
  const allowed = said("Nearby", [{ _tag: "Own", what: "thread.search" }, "allow"]);
  const kinds = ["thread.search", "thread.read", "thread.send", "thread.escalate"] as const;
  const actions = kinds.map((kind) => chainOf({ kind, target: "Pier" }));
  expect(actions.map((chain) => word(chain, [full]))).toEqual(["ask", "ask", "ask", "ask"]);
  expect(actions.map((chain) => word(chain, [allowed], [full]))).toEqual(["allow", "ask", "ask", "ask"]);
});
