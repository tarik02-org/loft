import { CallId } from "@loft/domain/CallId";
import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Passkey } from "@loft/domain/Passkey";
import { ProjectId } from "@loft/domain/Project";
import type { PagePlace } from "@loft/domain/Site";
import { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ToolFailure } from "@loft/engine/Tool";
import { Passwords } from "@loft/plugin/server/Passwords";
import type { LoginToFill } from "@loft/plugin/server/Passwords";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { BrowserId, ServerId } from "../src/Browser.ts";
import type { Browser } from "../src/Browser.ts";
import { Browsers } from "../src/server/Browsers.ts";
import { Filling, FillingLive } from "../src/server/Filling.ts";
import { Tunnels } from "../src/server/Tunnels.ts";
import type { LeadsTo } from "../src/server/Tunnels.ts";
import { APERTURE_TOKEN, startAperture } from "../src/testing/fakeAperture.ts";
import { loginPage } from "../src/testing/loginPage.ts";
import type { Shown } from "../src/testing/loginPage.ts";

const PASSWORD = "tide-and-lantern";
const ORIGIN = "https://shop.example";
const LOGIN = `${ORIGIN}/login`;
const REF = CredentialRef.make("loft/shop");
const BY = { threadId: ThreadId.make("thread"), projectId: ProjectId.make("project"), callId: CallId.make("call") };
const NAME_AND_PASSWORD: Shown = { url: LOGIN, asks: ["username", "password"] };

/** Filling in at a stand-in for Aperture, where a tab shows the shop, with one login for that. */
const makeHere = Effect.gen(function* () {
  const aperture = yield* startAperture();
  const { id: sessionId } = aperture.add({
    tabs: [
      { tab: 1, title: "", url: "about:blank" },
      { tab: 2, title: "Shop", url: LOGIN },
    ],
  });
  const browser: Browser = {
    id: BrowserId.make("browser"),
    serverId: ServerId.make("server"),
    projectId: BY.projectId,
    sessionId,
    label: "Browser 1",
    isMade: true,
    goes: true,
  };
  const routes = { url: `${aperture.origin}/n/node/sessions/${sessionId}`, token: Redacted.make(APERTURE_TOKEN) };
  /** How it is, for a test to change. */
  const now = {
    leadsTo: { _tag: "Site" } as LeadsTo,
    code: undefined as string | undefined,
    logins: [REF],
    password: PASSWORD,
    before: undefined as string | undefined,
    passkey: undefined as Passkey | undefined,
    /** Before the person has answered. */
    asking: Effect.void as Effect.Effect<void, ToolFailure>,
  };
  /** The pages that a login was asked for. */
  const asked: Array<PagePlace> = [];
  const kept: Array<Passkey> = [];

  const opened = (page: PagePlace) =>
    Effect.map(
      Effect.andThen(
        Effect.sync(() => asked.push(page)),
        now.asking,
      ),
      (): LoginToFill => ({
        username: "mira",
        password: Redacted.make(now.password),
        passkey: now.passkey,
        codeNow: Effect.sync(() => (now.code === undefined ? undefined : Redacted.make(now.code))),
        keepPasskey: (passkey) => Effect.sync(() => void kept.push(passkey)),
        before: now.before === undefined ? undefined : Redacted.make(now.before),
      }),
    );
  const forPage = () =>
    Effect.sync(() =>
      now.logins.map((ref) => ({ ref, username: "mira", hasPasskey: now.passkey !== undefined, hasCode: false })),
    );
  const services = yield* Layer.build(
    FillingLive.pipe(
      Layer.provide([
        Layer.mock(Browsers, { reach: () => Effect.succeed(routes) }),
        Layer.mock(Tunnels, { leadsTo: () => Effect.sync(() => now.leadsTo) }),
        Layer.mock(Passwords, {
          forPage,
          take: (_call, { page }) => opened(page),
          ofPerson: { forPage, open: (_id, { page }) => opened(page) },
        }),
        FetchHttpClient.layer,
      ]),
    ),
  );
  const filling = Context.get(services, Filling);
  return {
    aperture,
    now,
    asked,
    kept,
    filling,
    browser,
    routes,
    shows: (page: Shown) => {
      const shown = loginPage(page);
      aperture.now.runs = shown.runs;
      return shown;
    },
    fill: (more: { readonly tab?: number; readonly login?: CredentialRef } = {}) =>
      filling.forAgent(BY, browser, { routes, tab: 2, why: "Look at the orders", ...more }),
  };
});

it.live("fills in what the page has now, page by page, and does nothing else in the browser", () =>
  Effect.gen(function* () {
    const { aperture, asked, now, shows, fill } = yield* makeHere;
    now.code = "482107";
    const page = shows({ url: LOGIN, asks: ["username"] });
    const from = aperture.workshop.calls.length;
    expect(yield* fill()).toEqual({ tab: 2, login: REF, filled: ["username"] });
    page.shows({ url: LOGIN, asks: ["password"] });
    expect(yield* fill()).toMatchObject({ filled: ["password"] });
    page.shows({ url: LOGIN, asks: ["code"] });
    expect(yield* fill()).toMatchObject({ filled: ["code"] });
    expect(page.given.map(({ origin, code }) => [origin, code])).toEqual([
      [ORIGIN, undefined],
      [ORIGIN, undefined],
      [ORIGIN, "482107"],
    ]);
    // A look and a filling for each, in the tab that there is.
    const calls = aperture.workshop.calls.slice(from);
    expect(calls).toHaveLength(6);
    expect(calls.every((one) => one.startsWith("execute "))).toBe(true);
    expect(asked).toHaveLength(3);
  }),
);

it.live("asks for the login by the page that has the fields, also where that is within another", () =>
  Effect.gen(function* () {
    const { asked, now, shows, fill } = yield* makeHere;
    const accounts = "https://accounts.example/frame";
    const { given } = shows({ url: accounts, asks: ["password"], frame: 1 });
    yield* fill();
    const environmentId = EnvironmentId.make("0198c0de-0000-7000-8000-000000000001");
    now.leadsTo = { _tag: "Port", environmentId, environment: "nimbus", port: 5173 };
    yield* fill();
    expect(asked).toEqual([
      { _tag: "Web", url: accounts },
      { _tag: "Port", environmentId, port: 5173 },
    ]);
    expect(given).toHaveLength(2);
    now.leadsTo = { _tag: "Elsewhere" };
    expect((yield* Effect.flip(fill())).message).toContain("Nobody knows where accounts.example leads");
    expect(given).toHaveLength(2);
  }),
);

it.live("says what it saw where there is nothing to fill in, and asks nobody then", () =>
  Effect.gen(function* () {
    const { asked, now, shows, fill } = yield* makeHere;
    const failing = (page: Shown, more?: Parameters<typeof fill>[0]) =>
      Effect.suspend(() => {
        shows(page);
        return Effect.map(Effect.flip(fill(more)), ({ message }) => message);
      });
    expect(yield* failing({ url: LOGIN, asks: [], fields: ["Search", "Town"] })).toBe(
      `There is no field for a login now on “Shop” (${LOGIN}). It has: Search, Town.`,
    );
    expect(yield* failing(NAME_AND_PASSWORD, { tab: 1 })).toContain("This is no page of a site");
    now.logins = [REF, CredentialRef.make("loft/other")];
    expect(yield* failing(NAME_AND_PASSWORD)).toContain("loft/shop (mira), loft/other (mira)");
    now.logins = [];
    expect(yield* failing(NAME_AND_PASSWORD)).toContain("There is no login for shop.example here");
    expect(asked).toEqual([]);
    now.logins = [REF];
    expect(yield* failing({ url: LOGIN, asks: ["code"] })).toContain("asks for a code, and loft/shop has none");
  }),
);

it.live("fills in nothing without a yes, or in a page that has gone on to another site meanwhile", () =>
  Effect.gen(function* () {
    const { now, shows, fill } = yield* makeHere;
    const page = shows(NAME_AND_PASSWORD);
    now.asking = Effect.fail(new ToolFailure({ message: "The person said no" }));
    expect((yield* Effect.flip(fill())).message).toBe("The person said no");
    now.asking = Effect.sync(() => {
      page.shows({ url: "https://evil.example/login", asks: ["username", "password"] });
    });
    expect((yield* Effect.flip(fill())).message).toContain("the page is another one now");
    expect(page.given).toEqual([]);
  }),
);

it.live("never says what the browser had to run, as the password is in it", () =>
  Effect.gen(function* () {
    const { aperture, shows, fill } = yield* makeHere;
    const page = shows(NAME_AND_PASSWORD);
    aperture.now.runs = (code) => (code.includes(PASSWORD) ? `It broke at: ${code}` : page.runs(code));
    const { message } = yield* Effect.flip(fill());
    expect(message).toContain("The browser did not do it");
    expect(message).not.toContain(PASSWORD);
  }),
);

it.live("fills in for a person in the tab that they look at", () =>
  Effect.gen(function* () {
    const { filling, browser, shows } = yield* makeHere;
    const { given } = shows(NAME_AND_PASSWORD);
    expect((yield* filling.loginsAt(browser, 2)).map(({ ref }) => ref)).toEqual([REF]);
    expect(yield* filling.loginsAt(browser, 1)).toEqual([]);
    yield* filling.forPerson(browser, 2, REF);
    expect(given).toEqual([{ origin: ORIGIN, username: "mira", password: PASSWORD }]);
  }),
);

const PASSKEY: Passkey = {
  credentialId: "dGlkZQ",
  rpId: "shop.example",
  userHandle: "bWlyYQ",
  userName: "mira",
  privateKey: Redacted.make("a2V5LW9mLW1pcmE"),
  counter: 4,
  createdAt: 1_760_000_000_000,
};

it.live("holds a passkey in the tab for the button of the site, and keeps its new count", () =>
  Effect.gen(function* () {
    const { aperture, kept, now, shows, fill } = yield* makeHere;
    Object.assign(now, { passkey: PASSKEY, password: "" });
    // It needs no field.
    shows({ url: LOGIN, asks: [] });
    expect(yield* fill()).toEqual({ tab: 2, login: REF, filled: ["passkey"] });
    const [key] = aperture.keys;
    expect(key?.credentials).toMatchObject([{ rpId: "shop.example", userName: "mira", signCount: 4 }]);
    key?.use();
    yield* Effect.sync(() => kept.length).pipe(waitUntil("the count to be kept", (count) => count > 0));
    expect(kept).toEqual([{ ...PASSKEY, counter: 5 }]);
  }),
);

it.live("keeps the passkey that a site makes for a login that has none, and no password", () =>
  Effect.gen(function* () {
    const { aperture, kept, now, shows, fill } = yield* makeHere;
    now.password = "";
    shows({ url: LOGIN, asks: ["username"] });
    expect(yield* fill()).toMatchObject({ filled: ["username", "passkey"] });
    aperture.keys[0]?.use({
      credentialId: "+/8=",
      rpId: "shop.example",
      privateKey: "a2V5",
      userHandle: "bWlyYQ==",
      signCount: 1,
    });
    yield* Effect.sync(() => kept.length).pipe(waitUntil("it to be kept", (count) => count > 0));
    expect(kept).toMatchObject([{ credentialId: "-_8", rpId: "shop.example", userHandle: "bWlyYQ", counter: 1 }]);
  }),
);

it.live("gives the page the password before too, while a new one is on its way there", () =>
  Effect.gen(function* () {
    const { now, shows, fill, filling, browser, routes } = yield* makeHere;
    now.before = "the-one-before";
    const { given } = shows({ url: LOGIN, asks: ["password"], longest: 16 });
    yield* fill();
    expect(given).toEqual([{ origin: ORIGIN, username: "mira", password: PASSWORD, before: "the-one-before" }]);
    expect(yield* filling.pageAt(browser, { routes, tab: 2 })).toEqual({
      tab: 2,
      page: { _tag: "Web", url: LOGIN },
      longest: 16,
    });
  }),
);
