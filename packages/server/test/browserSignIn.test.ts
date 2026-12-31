// @module-tag database
import type { Line } from "@loft/domain/Permission";
import { credentialRefOf, OWN_STORE } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import type { LoginSaid, NewValue } from "@loft/domain/Keychain";
import type { Answer } from "@loft/domain/Request";
import { siteName } from "@loft/domain/siteWords";
import { WebSite } from "@loft/domain/Site";
import type { Site } from "@loft/domain/Site";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { Browsers } from "@loft/plugin-aperture/server/Browsers";
import { aperturePlugin } from "@loft/plugin-aperture/server/plugin";
import { Ports } from "@loft/plugin-aperture/server/Ports";
import { Servers } from "@loft/plugin-aperture/server/Servers";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { beforeEach, expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { APERTURE_TOKEN, startAperture } from "@loft/plugin-aperture/testing/fakeAperture";
import { loginPage } from "@loft/plugin-aperture/testing/loginPage";
import { askedFor, environment, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, resultOf } from "./support/plain.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { saveZone } from "./support/saidSettings.ts";
import { use } from "./support/tools.ts";
import { zoneSays } from "./support/policies.ts";

const app = lettingOut([aperturePlugin], Effect.all({ servers: Servers, browsers: Browsers, ports: Ports }));
const aperture = await forFile(startAperture());
beforeEach(() => {
  aperture.now.runs = () => undefined;
});

const SHOP: ReadonlyArray<Site> = [{ _tag: "Web", address: WebSite.make("shop.example") }];
const PASSWORD = "tide-and-lantern";
const LOGIN = "https://shop.example/login";

let made = 0;
const secret = Effect.fnUntraced(function* (zoneId: ZoneId, value: NewValue, login?: LoginSaid) {
  made += 1;
  return yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: CredentialName.make(`sign-in-${made}`),
    description: "",
    zones: onlyIn(zoneId),
    value,
    ...(login === undefined ? {} : { login }),
  });
});
/** A thread with an Aperture, and a login of the shop. */
const working = Effect.fnUntraced(function* (lines: ReadonlyArray<Line>, login: LoginSaid = { sites: SHOP }) {
  const { id: zoneId, name } = yield* zone;
  yield* saveZone(zoneId, { name, settings: { equipment: { "*": "on" } } });
  yield* zoneSays(zoneId, ...lines);
  const services = yield* app.services;
  const token = yield* secret(zoneId, { _tag: "Secret", value: APERTURE_TOKEN });
  yield* services.servers.add({ address: aperture.origin, credential: token, place: null });
  const ref = yield* secret(zoneId, { _tag: "Login", username: "mira", password: PASSWORD }, login);
  const local = yield* environment(zoneId);
  const { id, projectId } = yield* thread([local]);
  return { ...services, id, projectId, zoneId, ref, local, browser: yield* services.browsers.create(projectId) };
});
const JOIN = "https://harbour.example/join";
/** Has the agent ask for a new login, and the person answer; with what there is then. */
const makingLogin = Effect.fnUntraced(function* (id: ThreadId, answer: Answer) {
  const before = (yield* settled(id, 0)).at(-1)?.position ?? 0;
  const wanted = { username: "mira@tide.example", why: "To order" };
  const { ask, id: requestId } = yield* askedFor(id, call("aperture__make_login", wanted));
  yield* (yield* Requests).answer(requestId, answer);
  const result = resultOf(yield* settled(id, before));
  const credentials = yield* Credentials;
  const login = (yield* credentials.list).find(({ sites = [] }) =>
    sites.some((one) => siteName(one, []) === "harbour.example"),
  );
  const value = login === undefined ? undefined : yield* credentials.read(login.ref);
  return { ask, result, login, password: value?._tag === "Login" ? Redacted.value(value.password) : undefined };
});

layer(LoftTest({ plugins: [aperturePlugin, app.plugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("fills in a login over two pages by one yes, without a word of the password to the agent", () =>
    Effect.gen(function* () {
      const { id, browser, ref } = yield* working([], { sites: SHOP, code: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" });
      const session = yield* Effect.fromNullishOr(aperture.sessions.get(browser.sessionId));
      session.tabs = [{ tab: 3, title: "Shop", url: LOGIN }];
      const page = loginPage({ url: LOGIN, asks: ["username", "password"] });
      aperture.now.runs = page.runs;
      const before = (yield* settled(id, 0)).at(-1)?.position ?? 0;
      const { ask, id: requestId } = yield* askedFor(id, call("aperture__fill_login", { why: "Look at the orders" }));
      const early = page.given.length;
      yield* (yield* Requests).answer(requestId, { _tag: "Approved" });
      const first = resultOf(yield* settled(id, before));
      page.shows({ url: LOGIN, asks: ["code"] });
      // Nobody is asked again for the next page of the same form.
      const second = yield* use(id, "aperture__fill_login", { why: "Look at the orders" });

      expect(ask).toMatchObject({ action: { kind: "credential.use", detail: "Look at the orders" } });
      expect(early).toBe(0);
      expect(JSON.parse(first?.text ?? "")).toEqual({
        browser: browser.id,
        tab: 3,
        login: ref,
        filled: ["username", "password"],
      });
      expect(JSON.parse(second.text)).toMatchObject({ filled: ["code"] });
      expect(page.given).toMatchObject([
        { username: "mira", password: PASSWORD },
        { code: expect.stringMatching(/^\d{6}$/) },
      ]);
      expect(`${first?.text} ${second.text}`).not.toContain(PASSWORD);
    }),
  );

  it.effect(
    "makes a login that only the keychain knows once the person allows it, and fills that in by the same yes",
    () =>
      Effect.gen(function* () {
        const { id, browser } = yield* working([]);
        const session = yield* Effect.fromNullishOr(aperture.sessions.get(browser.sessionId));
        session.tabs = [{ tab: 3, title: "Harbour", url: JOIN }];
        const page = loginPage({ url: JOIN, asks: ["username", "password"], longest: 16 });
        aperture.now.runs = page.runs;
        const declined = yield* makingLogin(id, { _tag: "Declined" });
        expect(declined.login).toBeUndefined();
        const agreed = yield* makingLogin(id, { _tag: "Approved" });
        expect(agreed.ask).toMatchObject({
          action: { kind: "aperture.sign-up", target: "harbour.example", detail: "To order" },
          signUp: { username: "mira@tide.example", length: 16, keptAs: "loft/harbour" },
        });
        expect(JSON.parse(agreed.result?.text ?? "")).toEqual({ login: "loft/harbour" });
        expect(agreed.password).toHaveLength(16);
        // Making it touches no page.
        expect(page.given).toEqual([]);
        const filled = yield* use(id, "aperture__fill_login", { login: "loft/harbour", why: "To order" });
        yield* (yield* Credentials).remove(credentialRefOf("harbour"));
        expect(JSON.parse(filled.text)).toMatchObject({ filled: ["username", "password"] });
        expect(page.given).toEqual([
          { origin: "https://harbour.example", username: "mira@tide.example", password: agreed.password },
        ]);
        expect(`${agreed.result?.text} ${filled.text}`).not.toContain(agreed.password);
      }),
  );
});
