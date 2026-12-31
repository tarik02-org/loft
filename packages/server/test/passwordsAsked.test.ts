import { CredentialRef, credentialRefOf, StoreName } from "@loft/domain/Credential";
import type { Passkey } from "@loft/domain/Passkey";
import { PluginId } from "@loft/domain/Plugin";
import type { Answer, Request } from "@loft/domain/Request";
import { WebSite } from "@loft/domain/Site";
import type { PagePlace, Site } from "@loft/domain/Site";
import type { ThreadId } from "@loft/domain/Thread";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { PlaceClosed } from "@loft/plugin/server/PasswordPlaces";
import type { CredentialToKeep } from "@loft/plugin/server/PasswordPlaces";
import type { ChangeWanted, LoginWanted, NewLoginWanted } from "@loft/plugin/server/Passwords";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import type { PlaceOfPlugin } from "../src/credentials/CredentialPlaces.ts";
import type { LoginKept } from "../src/credentials/Credentials.ts";
import { makePluginPasswords } from "../src/plugins/passwords.ts";
import { makeKeychainHere } from "./support/kits/keychainHere.ts";
import type { KeychainHere } from "./support/kits/keychainHere.ts";
import { approved } from "./support/longer.ts";
import { ofCredential, ofKey } from "./support/policies.ts";

const PASSWORD = "tide-and-lantern";
const SHOP: Site = { _tag: "Web", address: WebSite.make("shop.example.com") };
const PAGE: PagePlace = { _tag: "Web", url: "https://shop.example.com/orders" };
const VAULT = StoreName.make("vault");
const IN_VAULT = CredentialRef.make("vault/shop");
const PASSKEY: Passkey = {
  credentialId: "dGlkZQ",
  rpId: "shop.example.com",
  userHandle: "bWlyYQ",
  userName: "mira",
  privateKey: Redacted.make("a2V5"),
  counter: 4,
  createdAt: 1_760_000_000_000,
};
const act = (name: string) => ({
  action: PluginTool.makeAction({ plugin: "browser", name, does: name }),
  tool: `browser/${name}`,
});
const JOIN: PagePlace = { _tag: "Web", url: "https://www.harbour.example/join" };
const joining = (more: Partial<NewLoginWanted> = {}): NewLoginWanted => ({
  ...act("sign-up"),
  page: JOIN,
  why: "To order",
  username: "mira@tide.example",
  isPasskey: false,
  longest: 16,
  ...more,
});
const yes: Answer = { _tag: "Approved" };
const no: Answer = { _tag: "Declined", note: "Not today" };

/** What Loft hands to a plugin that fills logins in, for a thread and for a person. */
const makeHere = Effect.gen(function* () {
  const here = yield* makeKeychainHere;
  const { context, credentials, projectId, threadId, zoneId, places } = here;
  const passwords = yield* Effect.provideContext(makePluginPasswords(), context);
  const callOf = (id: ThreadId) => Effect.map(here.call, (callId) => ({ threadId: id, projectId, callId }));
  return {
    ...here,
    passwords,
    callOf,
    login: (name: string, login: LoginKept = { sites: [SHOP] }, username = "mira") =>
      Effect.as(
        credentials.create(
          { ref: credentialRefOf(name), description: "", zones: onlyIn(zoneId), login },
          { _tag: "Login", username, password: Redacted.make(PASSWORD) },
        ),
        credentialRefOf(name),
      ),
    /** Has the agent want one for a page; it waits for as long as nobody answers. */
    takes: (ref: CredentialRef, more: Partial<LoginWanted> = {}) =>
      Effect.gen(function* () {
        const wanted = { ref, page: PAGE, at: "Browser 1", why: "Look at the orders", ...more };
        const call = yield* callOf(threadId);
        return yield* Effect.forkChild(passwords.take(call, wanted), { startImmediately: true });
      }),
    signsUp: (more?: Partial<NewLoginWanted>) =>
      Effect.flatMap(callOf(threadId), (call) =>
        Effect.forkChild(passwords.make(call, joining(more)), { startImmediately: true }),
      ),
    changes: (ref: CredentialRef, more: Partial<ChangeWanted> = {}) =>
      Effect.flatMap(callOf(threadId), (call) =>
        Effect.forkChild(
          passwords.change(call, {
            ...act("change-password"),
            ref,
            page: PAGE,
            why: "It leaked",
            longest: null,
            isBack: false,
            ...more,
          }),
          { startImmediately: true },
        ),
      ),
    passwordOf: (ref: CredentialRef) =>
      Effect.map(credentials.read(ref), (value) =>
        value._tag === "Login" ? Redacted.value(value.password) : undefined,
      ),
    /** Where a plugin has logins, of this zone. */
    vault: Effect.fnUntraced(function* (mayWrite = false) {
      const kept: Array<CredentialToKeep> = [];
      const now = { zones: onlyIn(zoneId), sites: [SHOP], isOpen: true };
      const whenOpen = <A>(value: A) =>
        Effect.suspend(() =>
          now.isOpen ? Effect.succeed(value) : Effect.fail(new PlaceClosed({ detail: "The vault is locked" })),
        );
      const place: PlaceOfPlugin = {
        name: VAULT,
        title: "Vault",
        plugin: PluginId.make("vault"),
        zones: Effect.sync(() => now.zones),
        credentials: Effect.sync(() => [
          {
            kind: "login" as const,
            ref: IN_VAULT,
            username: "mira",
            description: "",
            sites: now.sites,
            hasCode: false,
          },
        ]),
        open: () => whenOpen({ _tag: "Login", username: "mira", password: Redacted.make(PASSWORD) }),
        codeNow: () => Effect.undefined,
        writing: {
          isAllowed: Effect.succeed(mayWrite),
          add: (credential) => Effect.sync(() => void kept.push(credential)),
          change: () => Effect.void,
          keepPasskey: () => Effect.void,
        },
      };
      yield* places.register(place);
      return { now, kept };
    }),
  };
});
type Here = Effect.Success<typeof makeHere>;

/** The request that a waiting call has the person see, and what came of the call once they have answered. */
const answering = <A, E>(
  { asked, answer, threadId }: Pick<KeychainHere, "asked" | "answer" | "threadId">,
  waiting: Fiber.Fiber<A, E>,
  how: Answer | ((request: Request) => Effect.Effect<Answer, unknown>),
) =>
  Effect.gen(function* () {
    const request = yield* Effect.fromNullishOr((yield* asked(threadId))[0]);
    yield* answer(request, typeof how === "function" ? yield* how(request) : how);
    return { request, came: yield* Effect.result(Fiber.join(waiting)) };
  });
const failure = (message: string) => ({ _tag: "Failure", failure: { message: expect.stringContaining(message) } });

it.effect("asks the person before a login is filled in, by the site that the page is on", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const ref = yield* here.login("shop");
    const declined = yield* answering(here, yield* here.takes(ref), no);
    expect(declined.request.ask).toMatchObject({
      _tag: "Approval",
      action: { target: "loft/shop:fill/shop.example.com", detail: "Look at the orders" },
      key: { ref, at: "Browser 1", use: { _tag: "Filling", site: "shop.example.com" } },
    });
    expect(declined.came).toMatchObject(failure("Not today"));
    const agreed = yield* answering(here, yield* here.takes(ref), approved);
    const login = yield* Effect.fromResult(agreed.came);
    expect([login.username, Redacted.value(login.password)]).toEqual(["mira", PASSWORD]);
    // Nobody is asked again.
    expect((yield* Fiber.join(yield* here.takes(ref))).username).toBe("mira");
  }),
);

it.effect("takes one yes for all pages of a site in a thread, unless the person is to be asked each time", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const sites: ReadonlyArray<Site> = [SHOP, { _tag: "Web", address: WebSite.make("accounts.example.com") }];
    const ref = yield* here.login("shop", { sites });
    yield* answering(here, yield* here.takes(ref), yes);
    const next: PagePlace = { _tag: "Web", url: "https://shop.example.com/code" };
    expect((yield* Fiber.join(yield* here.takes(ref, { page: next }))).username).toBe("mira");
    const elsewhere: PagePlace = { _tag: "Web", url: "https://accounts.example.com/" };
    const other = yield* answering(here, yield* here.takes(ref, { page: elsewhere }), no);
    expect(other.came).toMatchObject(failure("Not today"));
    yield* here.say({ _tag: "Everywhere" }, ofKey(ref, "fill", "always"));
    expect((yield* answering(here, yield* here.takes(ref), no)).came).toMatchObject(failure("Not today"));
  }),
);

it.effect("never lets a login onto a page of another site, whoever would allow it", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    yield* here.say({ _tag: "Everywhere" }, ofCredential("loft/*", "allow"));
    const ref = yield* here.login("shop");
    for (const url of [
      "https://shop.example.com.evil.example/",
      "http://shop.example.com/",
      "https://shop.example.com:8443/",
      "https://example.com/",
    ]) {
      const refused = yield* Effect.flip(Fiber.join(yield* here.takes(ref, { page: { _tag: "Web", url } })));
      expect([url, refused.message]).toEqual([url, expect.stringContaining("is not for this page")]);
    }
    const nobodys = yield* Effect.flip(Fiber.join(yield* here.takes(credentialRefOf("none"))));
    expect(nobodys.message).toContain("There is no login");
    expect(yield* here.asked(here.threadId, 0)).toEqual([]);
  }),
);

it.effect("does not hand out what was changed or taken away while the person was asked", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const { now } = yield* here.vault();
    const meanwhile = (change: () => void) =>
      Effect.flatMap(here.takes(IN_VAULT), (waiting) =>
        answering(here, waiting, () =>
          Effect.sync(() => {
            change();
            return yes;
          }),
        ),
      );
    const sites = yield* meanwhile(() => {
      now.sites = [];
    });
    expect(sites.came).toMatchObject(failure("vault/shop is not for this page"));
    now.sites = [SHOP];
    const zones = yield* meanwhile(() => {
      now.zones = NO_ZONE;
    });
    expect(zones.came).toMatchObject(failure("There is no login"));
    now.zones = onlyIn(here.zoneId);
    const locked = yield* meanwhile(() => {
      now.isOpen = false;
    });
    expect(locked.came).toMatchObject(failure("The vault is locked"));
    now.isOpen = true;
    expect((yield* meanwhile(() => {})).came).toMatchObject({ _tag: "Success", success: { username: "mira" } });
  }),
);

it.effect("goes by what is said of all logins of a place, and of one login before that", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    yield* here.vault();
    const all = ofKey(CredentialRef.make("vault/*"), "fill", "allow");
    yield* here.say({ _tag: "Everywhere" }, all);
    expect((yield* Fiber.join(yield* here.takes(IN_VAULT))).username).toBe("mira");
    yield* here.say({ _tag: "Everywhere" }, all, ofKey(IN_VAULT, "fill", "never"));
    yield* Effect.flip(Fiber.join(yield* here.takes(IN_VAULT)));
  }),
);

it.effect("names an agent the logins of the page, and none once somebody outside has written to it", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const ref = yield* here.login("shop", { sites: [SHOP], code: Redacted.make("GEZDGNBVGY3TQOJQ") });
    yield* here.login("elsewhere", { sites: [{ _tag: "Web", address: WebSite.make("other.example") }] });
    yield* here.credentials.create(
      { ref: credentialRefOf("no-login"), description: "", zones: onlyIn(here.zoneId) },
      { _tag: "Secret", value: Redacted.make("x") },
    );
    const named = Effect.flatMap(here.callOf(here.threadId), (call) => here.passwords.forPage(call, PAGE));
    expect(yield* named).toEqual([{ ref, username: "mira", hasPasskey: false, hasCode: true }]);
    yield* here.isWrittenTo(here.threadId, yield* here.outsider(null));
    expect((yield* Effect.flip(named)).message).toContain("A program outside has written here");
  }),
);

it.effect("names a person the login first that was filled in last on this site, and opens it for no other page", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const { projectId, passwords } = here;
    const [first, later] = [yield* here.login("a-first"), yield* here.login("b-later", undefined, "noor")];
    yield* here.credentials.savePasskey(later, PASSKEY);
    const logins = passwords.ofPerson.forPage(projectId, PAGE);
    expect(yield* logins).toEqual([
      { ref: first, username: "mira", hasPasskey: false, hasCode: false },
      { ref: later, username: "noor", hasPasskey: true, hasCode: false },
    ]);
    const open = (ref: CredentialRef, page = PAGE) => passwords.ofPerson.open(projectId, { ref, page });
    yield* TestClock.adjust("1 minute");
    expect((yield* open(later)).passkey).toEqual(PASSKEY);
    expect((yield* logins).map(({ ref }) => ref)).toEqual([later, first]);
    yield* TestClock.adjust("1 minute");
    yield* open(first);
    expect((yield* logins).map(({ ref }) => ref)).toEqual([first, later]);
    const elsewhere: PagePlace = { _tag: "Web", url: "https://evil.example/" };
    expect((yield* Effect.flip(open(first, elsewhere))).message).toContain("is not for this page");
  }),
);

/** The logins that Loft keeps for the harbour. */
const harbours = ({ credentials }: Here) =>
  Effect.map(credentials.list, (all) => all.filter(({ ref }) => ref.startsWith("loft/harbour")));

it.effect("makes a password for a new account once the person allows it, and keeps it before it is used", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const declined = yield* answering(here, yield* here.signsUp(), no);
    expect(declined.request.ask).toMatchObject({
      action: { kind: "browser.sign-up", target: "www.harbour.example", detail: "To order" },
      signUp: {
        username: "mira@tide.example",
        length: 16,
        keptAs: "loft/harbour",
      },
    });
    expect(declined.came).toMatchObject(failure("Not today"));
    expect(yield* harbours(here)).toEqual([]);

    const ref = yield* Effect.fromResult((yield* answering(here, yield* here.signsUp(), yes)).came);
    expect(yield* harbours(here)).toMatchObject([
      { ref, zones: onlyIn(here.zoneId), sites: [{ _tag: "Web", address: "www.harbour.example" }] },
    ]);
    // Whoever allowed it has allowed that it is filled in there.
    const login = yield* Fiber.join(yield* here.takes(ref, { page: JOIN }));
    expect(login.username).toBe("mira@tide.example");
    expect(Redacted.value(login.password)).toHaveLength(16);
  }),
);

it.effect("goes on with the same login until it was filled in, and makes another one then", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const signUp = Effect.fnUntraced(function* (more?: Partial<NewLoginWanted>) {
      return yield* Effect.fromResult((yield* answering(here, yield* here.signsUp(more), yes)).came);
    });
    const first = yield* signUp();
    const password = yield* here.passwordOf(first);
    expect([yield* signUp(), yield* here.passwordOf(first)]).toEqual([first, password]);
    // It is too long for what the page says now, or for somebody else.
    expect(yield* signUp({ longest: 12 })).toBe("loft/harbour-2");
    expect(yield* signUp({ username: "noor" })).toBe("loft/harbour-3");
    // As it is noted once somebody may fill it in.
    yield* here.credentialUses.record(first, { by: "page", at: "www.harbour.example" });
    expect(yield* signUp({ longest: 16 })).toBe("loft/harbour-2");
  }),
);

it.effect("makes a login with a passkey alone where the site asks for no password", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const { request, came } = yield* answering(here, yield* here.signsUp({ isPasskey: true }), yes);
    expect(request.ask).toMatchObject({ signUp: { isPasskey: true, keptAs: "loft/harbour" } });
    const ref = yield* Effect.fromResult(came);
    // A login with a password is another one, though nobody has used either.
    const other = yield* answering(here, yield* here.signsUp(), yes);
    expect(yield* Effect.fromResult(other.came)).toBe("loft/harbour-2");
    const again = yield* answering(here, yield* here.signsUp({ isPasskey: true }), yes);
    expect(yield* Effect.fromResult(again.came)).toBe(ref);
    // By this a page needs no field for it.
    const known = yield* here.passwords.forPage(yield* here.callOf(here.threadId), JOIN);
    expect(known.map((one) => [one.ref, one.hasPasskey])).toEqual([
      [ref, true],
      ["loft/harbour-2", false],
    ]);
    const login = yield* Fiber.join(yield* here.takes(ref, { page: JOIN }));
    expect(Redacted.value(login.password)).toBe("");
    yield* login.keepPasskey(PASSKEY);
    expect(yield* here.credentials.passkey(ref)).toEqual(PASSKEY);
  }),
);

it.effect("keeps nothing of an account that cannot be made", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const short = yield* Effect.flip(Fiber.join(yield* here.signsUp({ longest: 6 })));
    expect(short.message).toContain("no more than 6 characters");
    expect(yield* harbours(here)).toEqual([]);
  }),
);

it.effect("keeps a new login where the zone has a place that may be written to, or where the person says", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const { kept } = yield* here.vault(true);
    const { request, came } = yield* answering(here, yield* here.signsUp(), yes);
    expect(request.ask).toMatchObject({
      signUp: { keptAs: "vault/harbour", choices: ["vault/harbour", "loft/harbour"] },
    });
    expect(yield* Effect.fromResult(came)).toBe("vault/harbour");
    expect(kept).toMatchObject([{ ref: "vault/harbour", username: "mira@tide.example" }]);
    const own = { ...yes, keptAs: credentialRefOf("harbour") };
    const chosen = yield* answering(here, yield* here.signsUp(), own);
    expect(yield* Effect.fromResult(chosen.came)).toBe("loft/harbour");
    expect(kept).toHaveLength(1);
  }),
);

it.effect("changes a password once the person allows it, and has the old one be good again within an hour", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    const ref = yield* here.login("shop");
    const declined = yield* answering(here, yield* here.changes(ref), no);
    expect(declined.request.ask).toMatchObject({
      action: { kind: "browser.change-password", target: "loft/shop at shop.example.com", detail: "It leaked" },
    });
    expect(declined.came).toMatchObject(failure("Not today"));

    yield* here.credentials.write({ ref, description: "Of the pier", zones: onlyIn(here.zoneId) }, undefined);
    yield* Effect.fromResult((yield* answering(here, yield* here.changes(ref), yes)).came);
    const fresh = yield* here.passwordOf(ref);
    expect(fresh).toMatch(/^\S{20}$/);
    expect(yield* here.credentials.previous(ref)).toEqual(Redacted.make(PASSWORD));
    // Whoever fills in the form of the site gets both, without another question.
    const both = yield* Fiber.join(yield* here.takes(ref));
    expect([both.password, both.before].map((one) => one && Redacted.value(one))).toEqual([fresh, PASSWORD]);

    const back = { isBack: true };
    yield* Fiber.join(yield* here.changes(ref, back));
    expect(yield* here.passwordOf(ref)).toBe(PASSWORD);
    expect((yield* here.credentials.list).find((one) => one.ref === ref)?.description).toBe("Of the pier");
    expect((yield* Effect.flip(Fiber.join(yield* here.changes(ref, back)))).message).toContain("no new password");

    yield* Effect.fromResult((yield* answering(here, yield* here.changes(ref), yes)).came);
    yield* TestClock.adjust("61 minutes");
    expect((yield* Fiber.join(yield* here.takes(ref))).before).toBeUndefined();
    expect((yield* Effect.flip(Fiber.join(yield* here.changes(ref, back)))).message).toContain("within the last hour");
  }),
);

it.effect("changes no password that a policy keeps from pages, nor one of a place that Loft only reads", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    yield* here.vault();
    expect((yield* Effect.flip(Fiber.join(yield* here.changes(IN_VAULT)))).message).toContain("may only read");
    const ref = yield* here.login("shop");
    yield* here.say({ _tag: "Everywhere" }, ofKey(ref, "fill", "never"));
    expect((yield* Effect.flip(Fiber.join(yield* here.changes(ref)))).message).toContain("do not allow");
    expect(yield* here.asked(here.threadId, 0)).toEqual([]);
  }),
);
