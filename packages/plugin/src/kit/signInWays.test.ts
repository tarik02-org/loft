import { MethodId, OAuthAppId, ServiceId } from "@loft/domain/Connection";
import type { Connection, OAuthApp, Service } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { expect, it } from "vite-plus/test";

import { knownAddresses, waysToSignIn } from "./signInWays.ts";

const method = (id: string) => ({ id: MethodId.make(id), name: id, hint: "", page: null });
const service = (id: string, methods: Service["methods"]): Service => ({
  id: ServiceId.make(id),
  name: id,
  address: `https://${id}.example`,
  isElsewhere: true,
  methods,
});
const PAGE = { _tag: "OAuth", ...method("page"), address: null, needsSecret: true, scopes: [] } as const;
const TOKEN = { _tag: "Token", ...method("token") } as const;
const forge = service("forge", [PAGE, TOKEN]);
const tracker = service("tracker", [PAGE]);
const browsers = service("browsers", [TOKEN]);

const NAMES = ["own", "first", "other", "elsewhere"] as const;
const idOf = (name: (typeof NAMES)[number]) =>
  OAuthAppId.make(`0a1b2c3d-0000-4000-8000-00000000000${NAMES.indexOf(name)}`);
const app = (name: (typeof NAMES)[number], more: Partial<OAuthApp> = {}): OAuthApp => ({
  id: idOf(name),
  name,
  service: forge.id,
  address: forge.address,
  clientId: name,
  hasSecret: true,
  callback: null,
  ...more,
});
const account = (login: string, more: Partial<Connection> = {}): Connection => ({
  ref: CredentialRef.make(`loft/${login}`),
  service: forge.id,
  address: forge.address,
  method: PAGE.id,
  login,
  problem: null,
  app: null,
  lacks: [],
  ...more,
});
/** What each is of, with the name of an app. */
const idsOf = (...of: Parameters<typeof waysToSignIn>) =>
  waysToSignIn(...of).map((way) => (way._tag === "App" ? `app ${way.app.name}` : way.id));

it("offers accounts first, then the apps of these services, then what is new", () => {
  const apps = [
    app("own"),
    app("elsewhere", { address: "https://git.example" }),
    app("other", { service: tracker.id }),
  ];
  const accounts = [
    account("over", { problem: "It ran out" }),
    account("ann"),
    account("narrow", { lacks: ["admin"] }),
  ];
  expect(idsOf({ apps }, { services: [forge], accounts })).toEqual([
    "account loft/ann",
    // These lead to their service first.
    "account loft/narrow",
    "account loft/over",
    "app own",
    "app elsewhere",
    "app",
    "entered",
  ]);
});

it("says by which app an account was signed in only where there are several at its address", () => {
  const [own, other] = [app("own"), app("other")];
  const elsewhere = app("elsewhere", { address: "https://git.example" });
  const accounts = [account("ann", { app: own.id })];
  const appOf = (...apps: ReadonlyArray<OAuthApp>) => {
    const [first] = waysToSignIn({ apps }, { services: [forge], accounts });
    return first?._tag === "Account" ? first.app?.name : "no account";
  };
  expect(appOf(own, elsewhere)).toBeUndefined();
  expect(appOf(own, other, elsewhere)).toBe("own");
});

it("has only what a service takes, and one way for all of a kind", () => {
  expect(idsOf({ apps: [] }, { services: [browsers] })).toEqual(["entered"]);
  expect(idsOf({ apps: [] }, { services: [tracker] })).toEqual(["app"]);
  const [fresh, entered] = waysToSignIn({ apps: [] }, { services: [forge, tracker, browsers] });
  expect(fresh?._tag === "NewApp" && fresh.places.map((place) => place.service.id)).toEqual(["forge", "tracker"]);
  expect(entered?._tag === "Entered" && entered.places.map((place) => place.service.id)).toEqual(["forge", "browsers"]);
});

it("signs in again by the app that it was, or by another one at the same address", () => {
  const apps = [app("first"), app("own"), app("elsewhere", { address: "https://git.example" })];
  const again = account("ann", { app: idOf("own") });
  expect(idsOf({ apps }, { services: [forge, tracker], again })).toEqual(["app own", "app first", "app", "entered"]);
});

it("has only the apps at the one address that counts, and no way to another one", () => {
  const apps = [app("own"), app("elsewhere", { address: "https://git.example" })];
  expect(idsOf({ apps }, { services: [forge], address: "https://git.example" })).toEqual([
    "app elsewhere",
    "app",
    "entered",
  ]);
});

it("knows the addresses where somebody has been before", () => {
  const apps = [
    app("own", { address: "https://git.example" }),
    app("other", { service: tracker.id, address: "https://t.example" }),
  ];
  const connections = [account("ann", { address: "https://code.example" }), account("bob")];
  expect(knownAddresses(forge, { apps, connections })).toEqual([
    "https://code.example",
    "https://forge.example",
    "https://git.example",
  ]);
});
