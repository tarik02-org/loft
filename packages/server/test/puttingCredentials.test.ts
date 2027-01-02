import { CredentialRef, credentialRefOf, StoreName } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import type { Answer } from "@loft/domain/Request";
import { WebSite } from "@loft/domain/Site";
import type { Site } from "@loft/domain/Site";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import { PlaceClosed } from "@loft/plugin/server/PasswordPlaces";
import type { CredentialToKeep, PlacedCredential } from "@loft/plugin/server/PasswordPlaces";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { makeConnectingTools } from "../src/agent/connectingTools.ts";
import { Connections } from "../src/credentials/Connections.ts";
import { generateKey } from "../src/credentials/sshKeys.ts";
import { makeOffered, meantBy } from "../src/credentials/offered.ts";
import { makeKeychainHere } from "./support/kits/keychainHere.ts";
import { FREE_CREDENTIALS, ofCredential, ofOwn } from "./support/policies.ts";

const TOKEN = "garage-token-of-the-tide";
const OLD = "old-lantern";
const VAULT = StoreName.make("vault");
const SHOP = CredentialRef.make("vault/shop");
const NOTE = CredentialRef.make("vault/note");
const siteAt = (address: string): Site => ({ _tag: "Web", address: WebSite.make(address) });
const yes: Answer = { _tag: "Approved" };

/** One of the vault as Loft lists it. */
const listed = (one: CredentialToKeep): ReadonlyArray<PlacedCredential> => {
  if (one.kind === "login") {
    const { kind, ref, title, username, sites } = one;
    return [{ kind, ref, id: ref, description: title, username, sites, hasCode: false }];
  }
  return one.kind === "secret" ? [{ kind: one.kind, ref: one.ref, id: one.ref, description: one.title }] : [];
};

/** An agent with `save_credential`, a vault that has a login and a note, and the token `loft/garage` of its thread. */
const makeHere = Effect.gen(function* () {
  const here = yield* makeKeychainHere;
  const { context, credentials, places, projectId, threadId, zoneId } = here;
  const now = { mayWrite: true, isOpen: true };
  const kept: Array<CredentialToKeep> = [
    {
      kind: "login",
      ref: SHOP,
      title: "Shop",
      username: "mira",
      password: Redacted.make(OLD),
      sites: [siteAt("shop.example.com")],
    },
    { kind: "secret", ref: NOTE, title: "Note", value: Redacted.make("a note") },
  ];
  const whenOpen = <A>(value: () => A) =>
    Effect.suspend(() =>
      now.isOpen ? Effect.sync(value) : Effect.fail(new PlaceClosed({ detail: "The vault is locked", isLocked: true })),
    );
  yield* places.register({
    name: VAULT,
    title: "Vault",
    plugin: PluginId.make("vault"),
    zones: Effect.succeed(onlyIn(zoneId)),
    credentials: Effect.sync(() => kept.flatMap(listed)),
    open: (ref) =>
      whenOpen(() => {
        const one = kept.find((other) => other.ref === ref);
        return one?.kind === "login"
          ? { _tag: "Login", username: one.username, password: one.password }
          : { _tag: "Secret", value: one?.kind === "secret" ? one.value : Redacted.make("") };
      }),
    codeNow: () => Effect.undefined,
    lock: {
      about: Effect.succeed({ account: "mira", choices: [], usual: "day" }),
      open: () => Effect.void,
    },
    writing: {
      isAllowed: Effect.sync(() => now.mayWrite),
      add: (credential) => whenOpen(() => void kept.push(credential)),
      change: (ref, password) =>
        whenOpen(() => {
          const index = kept.findIndex((one) => one.ref === ref);
          const one = kept[index];
          if (one?.kind === "login") {
            kept[index] = { ...one, password };
          }
        }),
      keepPasskey: () => Effect.void,
    },
  });

  yield* credentials.create(
    { ref: credentialRefOf("garage"), description: "For the garage", zones: NO_ZONE, threadId },
    { _tag: "Secret", value: Redacted.make(TOKEN) },
  );

  const tool = yield* Effect.gen(function* () {
    const offeredTo = yield* makeOffered();
    const offered = offeredTo(threadId, projectId);
    const find = Effect.fnUntraced(function* (name: string) {
      return meantBy(yield* offered, name) ?? (yield* Tool.failed(`There is no credential "${name}" here.`));
    });
    const tools = yield* makeConnectingTools({ id: threadId, projectId }, offered, find);
    return yield* Effect.fromNullishOr(tools.find(({ name }) => name === "save_credential"));
  }).pipe(
    Effect.provide(Layer.mergeAll(Layer.mock(Connections, { get: () => Effect.undefined }), Digest.layerWebCrypto)),
    Effect.provideContext(context),
  );

  const start = Effect.fnUntraced(function* (
    input: Readonly<Record<string, unknown>>,
    callId = undefined as Effect.Success<typeof here.call> | undefined,
  ) {
    const call = { callId: callId ?? (yield* here.call), resumes: () => true };
    return yield* Effect.forkChild(Tool.answerOf(tool, input, call), { startImmediately: true });
  });

  return {
    ...here,
    now,
    kept,
    start,
    save: (input: Readonly<Record<string, unknown>>) => Effect.flatMap(start(input), Fiber.join),
    /** What the person was asked, who answers so once `meanwhile` has happened, and what came of it. */
    asking: Effect.fnUntraced(function* (
      input: Readonly<Record<string, unknown>>,
      answer: Answer = yes,
      meanwhile: Effect.Effect<unknown, unknown> = Effect.void,
    ) {
      const waiting = yield* start(input);
      const [request] = yield* here.asked(threadId);
      yield* meanwhile;
      yield* here.answer(request, answer);
      const { output, isError } = yield* Fiber.join(waiting);
      const action = request?.ask._tag === "Approval" ? request.ask.action : undefined;
      return { action, text: output.text, isError };
    }),
    passwordIn: (ref: CredentialRef) => {
      const one = kept.find((other) => other.ref === ref);
      return one?.kind === "login" ? Redacted.value(one.password) : undefined;
    },
    ownRefs: Effect.map(credentials.list, (all) => all.map(({ ref }): string => ref)),
  };
});

it.effect("copies one to a vault as a login, and tells the person who gets it, where and for which sites", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const { action, text, isError } = yield* here.asking({
      from: "loft/garage",
      kept_in: "vault",
      name: "garage-admin",
      description: "Garage",
      username: "admin",
      sites: ["https://garage.example.com/login"],
    });
    expect(action).toMatchObject({
      kind: "credential.add",
      target: "vault/garage-admin",
      does: "copy loft/garage to Vault, as vault/garage-admin",
    });
    expect(action?.detail.split("\n")).toEqual([
      "Available until now: Only this thread",
      `Available from now on: Zone ${here.zoneId}`,
      "User name: admin",
      "Sites: garage.example.com",
      "What for: Garage",
    ]);
    expect(isError).toBe(false);
    expect(text).toContain("vault/garage-admin");
    expect(JSON.stringify([action, text])).not.toContain(TOKEN);
    expect(here.kept.at(-1)).toMatchObject({
      kind: "login",
      ref: "vault/garage-admin",
      title: "Garage",
      username: "admin",
      sites: [siteAt("garage.example.com")],
    });
    expect(here.passwordIn(CredentialRef.make("vault/garage-admin"))).toBe(TOKEN);
    expect(yield* here.ownRefs).toEqual(["loft/garage"]);
    expect((yield* here.credentialUses.all).get("loft/garage")).toMatchObject([
      { by: "copiedTo", at: "vault/garage-admin", threadId: here.threadId },
    ]);
  }),
);

it.effect("asks about a copy whatever is allowed, and makes none of what the thread may not use", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const copy = { from: "loft/garage", kept_in: "vault" };
    yield* here.say({ _tag: "Everywhere" }, ...FREE_CREDENTIALS);
    expect(yield* here.asking(copy, { _tag: "Declined", note: "Not now" })).toMatchObject({ isError: true });
    yield* here.say({ _tag: "Everywhere" }, ofCredential("loft/garage", "never"));
    expect(yield* here.save(copy)).toMatchObject({ isError: true });
    yield* here.credentials.create(
      { ref: credentialRefOf("elsewhere"), description: "", zones: onlyIn(yield* here.zone) },
      { _tag: "Secret", value: Redacted.make(TOKEN) },
    );
    const foreign = yield* here.save({ ...copy, from: "loft/elsewhere" });
    expect(foreign.output.text).toContain("There is no credential");
    expect(here.kept).toHaveLength(2);
  }),
);

it.effect("copies nothing if what the person was asked about is something else by then", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const copy = { from: "loft/garage", kept_in: "vault" };
    const wider = here.credentials.keepFor(credentialRefOf("garage"), { projectId: here.projectId });
    expect((yield* here.asking(copy, yes, wider)).text).toContain("was changed while the person was asked");
    const readOnly = Effect.sync(() => {
      here.now.mayWrite = false;
    });
    expect(yield* here.asking(copy, yes, readOnly)).toMatchObject({ isError: true });
    expect(here.kept).toHaveLength(2);
  }),
);

it.effect("leaves keys and what Loft renews where they are", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const zones = onlyIn(here.zoneId);
    const [key, account] = [credentialRefOf("key"), credentialRefOf("account")];
    yield* here.credentials.create({ ref: key, description: "", zones }, generateKey(key));
    yield* here.credentials.create(
      { ref: account, description: "", zones },
      {
        _tag: "OAuth",
        accessToken: Redacted.make("a"),
        refreshToken: null,
        expiresAt: null,
        renewal: { _tag: "Nobody" },
      },
    );
    for (const from of [key, account]) {
      for (const to of [{ kept_in: "vault" }, { replaces: SHOP }]) {
        expect(yield* here.save({ from, ...to })).toMatchObject({ isError: true });
      }
    }
    expect(here.kept).toHaveLength(2);
    expect(here.passwordIn(SHOP)).toBe(OLD);
  }),
);

it.effect("replaces the password of a login that is there, and says which one and where the old one stays", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const replace = { from: "loft/garage", replaces: SHOP };
    yield* here.say({ _tag: "Everywhere" }, ...FREE_CREDENTIALS, ofCredential("vault/*", "allow"));
    const { action, isError } = yield* here.asking(replace);
    expect(isError).toBe(false);
    expect(action).toMatchObject({ target: SHOP, does: "replace the password of vault/shop with loft/garage" });
    for (const fact of [
      "Available until now: Only this thread",
      `Available from now on: Zone ${here.zoneId}`,
      "User name: mira",
      "Sites: shop.example.com",
      "Password until now: Vault keeps it in the history of the entry",
    ]) {
      expect(action?.detail).toContain(fact);
    }
    expect(here.passwordIn(SHOP)).toBe(TOKEN);
    expect(here.kept).toHaveLength(2);

    expect((yield* here.save({ ...replace, replaces: NOTE })).output.text).toContain("is no login");
    expect((yield* here.save({ ...replace, sites: ["evil.example"] })).output.text).toContain("leave out `sites`");
    here.now.mayWrite = false;
    expect((yield* here.save(replace)).output.text).toContain("Loft may only read vault/shop");
  }),
);

it.effect("keeps the sites, codes and the last password of a login of Loft's own whose password it replaces", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const ref = credentialRefOf("pier");
    const login = { sites: [siteAt("pier.example.com")], code: Redacted.make("GEZDGNBVGY3TQOJQ") };
    yield* here.credentials.create(
      { ref, description: "The pier", zones: onlyIn(here.zoneId), login },
      { _tag: "Login", username: "noor", password: Redacted.make(OLD) },
    );
    expect(yield* here.asking({ from: NOTE, replaces: ref })).toMatchObject({ isError: false });
    expect(yield* here.credentials.read(ref)).toEqual({
      _tag: "Login",
      username: "noor",
      password: Redacted.make("a note"),
    });
    expect(yield* here.credentials.previous(ref)).toEqual(Redacted.make(OLD));
    expect((yield* here.credentials.list).find((one) => one.ref === ref)).toMatchObject({
      description: "The pier",
      sites: login.sites,
      hasCode: true,
      zones: onlyIn(here.zoneId),
    });
  }),
);

it.effect("has the person unlock a vault, and makes one entry then", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    here.now.isOpen = false;
    const waiting = yield* here.start({ from: "loft/garage", kept_in: "vault" });
    yield* here.answer((yield* here.asked(here.threadId))[0], yes);
    const unlock = yield* here.asked(here.threadId).pipe(
      Effect.flatMap(([request]) => Effect.fromNullishOr(request)),
      Effect.tap(({ ask }) =>
        Effect.sync(() => expect(ask).toMatchObject({ _tag: "Visit", unlock: { place: VAULT } })),
      ),
    );
    expect(here.kept).toHaveLength(2);
    here.now.isOpen = true;
    yield* here.answer(unlock, { _tag: "Visited" });
    expect(yield* Fiber.join(waiting)).toMatchObject({ isError: false });
    expect(here.kept.slice(2)).toMatchObject([{ kind: "secret", ref: "vault/garage", title: "For the garage" }]);
  }),
);

it.effect("keeps a secret that the agent has in the vault once, also if Loft restarts before the person answers", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const input = { name: "hook", kept_in: "vault", secret: "shown-only-once" };
    const callId = yield* here.call;
    const cut = yield* here.start(input, callId);
    yield* here.asked(here.threadId);
    yield* Fiber.interrupt(cut);
    // Nobody can use it until the person has answered.
    expect((yield* here.credentials.list).find(({ ref }) => ref === "loft/hook")).toMatchObject({ zones: NO_ZONE });
    // Of a call that runs again only stars are left.
    const again = yield* here.start({ ...input, secret: "***" }, callId);
    yield* here.answer((yield* here.asked(here.threadId))[0], yes);
    expect(yield* Fiber.join(again)).toMatchObject({ isError: false });
    expect(here.kept.slice(2)).toEqual([
      { kind: "secret", ref: "vault/hook", title: "hook", value: Redacted.make("shown-only-once") },
    ]);
    expect(yield* here.ownRefs).toEqual(["loft/garage"]);

    expect(yield* here.asking({ ...input, name: "other" }, { _tag: "Declined" })).toMatchObject({ isError: true });
    expect(yield* here.ownRefs).toEqual(["loft/garage"]);
    expect(here.kept).toHaveLength(3);
  }),
);

it.effect("keeps in Loft what names no other place, though there is a vault to write to", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const input = { name: "shop", username: "mira", sites: ["shop.example.com"], secret: "said-here" };
    const { action } = yield* here.asking(input);
    expect(action?.detail).toContain("Sites: shop.example.com");
    expect((yield* here.credentials.list).find(({ ref }) => ref === "loft/shop")).toMatchObject({
      sites: [siteAt("shop.example.com")],
    });
    expect(here.kept).toHaveLength(2);
  }),
);

it.effect("writes nothing once the vault is open if that shows something else than the person agreed to", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const unlocking = Effect.fnUntraced(function* (meanwhile: Effect.Effect<unknown>) {
      here.now.isOpen = false;
      const waiting = yield* here.start({ from: "loft/garage", replaces: SHOP });
      yield* here.answer((yield* here.asked(here.threadId))[0], yes);
      const unlock = yield* here.asked(here.threadId).pipe(
        Effect.map(([request]) => request),
        waitUntil("the card to unlock it", (request) => request?.ask._tag === "Visit"),
      );
      yield* meanwhile;
      here.now.isOpen = true;
      yield* here.answer(unlock, { _tag: "Visited" });
      return yield* Fiber.join(waiting);
    });

    for (const line of [ofCredential("loft/garage", "never"), ofOwn("credentials.use", "never")]) {
      const denied = yield* unlocking(here.say({ _tag: "Everywhere" }, line));
      expect(denied).toMatchObject({ isError: true });
      yield* here.say({ _tag: "Everywhere" });
    }
    const moved = yield* unlocking(
      Effect.sync(() => {
        const [shop] = here.kept;
        if (shop?.kind === "login") {
          here.kept[0] = { ...shop, sites: [...shop.sites, siteAt("other.example")] };
        }
      }),
    );
    expect(moved.output.text).toContain("was changed while the person was asked");
    expect(here.passwordIn(SHOP)).toBe(OLD);
  }),
);

it.effect("keeps a secret that the agent has for this conversation if the vault refuses it after all", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const readOnly = Effect.sync(() => {
      here.now.mayWrite = false;
    });
    const input = { name: "hook", kept_in: "vault", secret: "shown-only-once" };
    const { text, isError } = yield* here.asking(input, yes, readOnly);
    expect(isError).toBe(true);
    expect(text).toContain("`loft/hook`");
    expect(text).not.toContain("shown-only-once");
    expect((yield* here.credentials.list).find(({ ref }) => ref === "loft/hook")).toMatchObject({
      threadId: here.threadId,
    });

    here.now.mayWrite = true;
    const callId = yield* here.call;
    const cut = yield* here.start({ ...input, name: "late" }, callId);
    yield* here.asked(here.threadId);
    yield* Fiber.interrupt(cut);
    here.now.mayWrite = false;
    const late = yield* Effect.flatMap(here.start({ ...input, name: "late", secret: "***" }, callId), Fiber.join);
    expect(late.output.text).toContain("`loft/late`");
    expect(yield* here.ownRefs).toContain("loft/late");

    here.now.mayWrite = true;
    yield* here.requests
      .ofThread(here.threadId)
      .pipe(
        Effect.flatMap(
          Effect.forEach((request) =>
            request.answer === null ? here.answer(request, { _tag: "Declined" }) : Effect.void,
          ),
        ),
      );
    expect(yield* here.asking({ from: "loft/hook", kept_in: "vault" })).toMatchObject({ isError: false });
    expect(here.kept.slice(2)).toMatchObject([{ ref: "vault/hook", value: Redacted.make("shown-only-once") }]);
  }),
);

it.effect("says on the card whose login it was and for which sites, where that is not the same", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const login = { sites: [siteAt("pier.example.com")] };
    yield* here.credentials.create(
      { ref: credentialRefOf("pier"), description: "", zones: onlyIn(here.zoneId), login },
      { _tag: "Login", username: "noor", password: Redacted.make(TOKEN) },
    );
    const from = "loft/pier";
    const no: Answer = { _tag: "Declined" };
    const other = ["User name of loft/pier: noor", "Sites of loft/pier: pier.example.com"];
    const replacing = yield* here.asking({ from, replaces: SHOP }, no);
    expect(replacing.action?.detail.split("\n")).toEqual(expect.arrayContaining(["User name: mira", ...other]));
    const renamed = yield* here.asking({ from, kept_in: "vault", username: "mira", sites: ["*.example.com"] }, no);
    expect(renamed.action?.detail.split("\n")).toEqual(
      expect.arrayContaining(["User name: mira", "Sites: all below example.com", ...other]),
    );
    expect((yield* here.asking({ from, kept_in: "vault" }, no)).action?.detail).not.toContain("of loft/pier");

    const [shop] = here.kept;
    if (shop?.kind === "login") {
      here.kept[0] = { ...shop, username: "" };
    }
    const unnamed = yield* here.asking({ from: SHOP, replaces: from }, no);
    expect(unnamed.action?.detail).toContain("User name of vault/shop: None");
  }),
);
