import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";

import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import { changedBy } from "@loft/domain/SettingsChange";
import type { Settings } from "@loft/domain/Settings";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { ApertureRpcs } from "@loft/plugin-aperture/ApertureRpcs";
import { ServerId } from "@loft/plugin-aperture/Browser";
import { ProxyId, WayId } from "@loft/plugin-aperture/Way";
import type { Proxy, TryProxy } from "@loft/plugin-aperture/Way";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const WORK = ZoneId.make("00000000-0000-4000-8000-0000000000aa");
const NIMBUS = WayId.make("environment/nimbus");
const server = {
  id: ServerId.make("one"),
  name: "work",
  address: "https://aperture.example",
  credential: CredentialRef.make("loft/aperture"),
  account: "Loft bot",
  place: null,
};

const TOKEN = CredentialRef.make("loft/hub-token");

let settings: Settings = {};
let proxies: ReadonlyArray<Proxy> = [];
const tried: Array<TryProxy> = [];
const app = await openApp(["Tidewatch"], (loft) => {
  loft.answer("settings.get", () => settings);
  loft.answer("settings.change", (change) => {
    settings = changedBy(settings, change);
    return settings;
  });
  loft.answer("zones.list", () => [{ id: WORK, name: "Work", isUsual: true, settings: {} }]);
  loft.answer("policies.list", () => []);
  loft.answer("credentials.list", () => ({
    stores: [OWN_STORE],
    credentials: [{ ref: TOKEN, kind: "secret", description: "", zones: onlyIn(WORK) }],
  }));
  loft.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("aperture"), name: "Aperture" }]]);
  loft.answerFor("aperture", ApertureRpcs, {
    servers: () => [server],
    browsers: () => [],
    statuses: () => [],
    unable: () => [],
    refusedSleep: () => [],
    ways: () => [{ id: NIMBUS, kind: "environment", kindName: "Environments", name: "nimbus", whyNot: null }],
    proxies: () => proxies,
    saveProxy: (proxy) => {
      const kept = { ...proxy, id: ProxyId.make("office") };
      proxies = [kept];
      return kept;
    },
    tryProxy: (proxy) => {
      tried.push(proxy);
      return "203.0.113.7";
    },
  });
});

const input = (name: string) => {
  const field = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] input")].find(
    ({ labels }) => labels?.[0]?.textContent.startsWith(name) === true,
  );
  if (field === undefined) {
    throw new Error(`No field ${name}`);
  }
  return field;
};

const proxiesPart = () => document.querySelector("[data-setting=proxies]");
const option = () =>
  [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === "nimbus");

const write = (name: string, text: string) => {
  flushSync(() => {
    typeInto(input(name), text);
  });
};

/** In the dialog that lies over that of the settings. */
const press = (name: string | RegExp) => {
  const button = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] form button")].find((one) => {
    const called = one.getAttribute("aria-label") ?? one.textContent.trim();
    return typeof name === "string" ? called === name : name.test(called);
  });
  expect(button?.disabled).toBe(false);
  flushSync(() => {
    button?.click();
  });
};

it("adds a proxy that was tried, and has new browsers go out through what there is", async () => {
  window.history.pushState(null, "", "/connections?section=browsers");
  await app.sees("No proxies yet.");
  flushSync(() => {
    proxiesPart()?.querySelector("button")?.click();
  });
  await app.sees("New proxy");
  write("Name", "office");
  write("Address", "socks5://office.example:1080");
  await app.until("the address in its field", () => input("Address").value === "socks5://office.example:1080");
  press("Test");
  await app.sees("Sites see 203.0.113.7");
  expect(tried).toEqual([{ address: "socks5://office.example:1080", credential: null, zones: onlyIn(WORK) }]);
  press("Add");
  await app.until("the proxy", () => proxiesPart()?.textContent.includes("socks5://office.example:1080") === true);
  expect(proxies).toMatchObject([{ name: "office", credential: null, zones: onlyIn(WORK) }]);

  await app.press("Connects through");
  await app.until("nimbus among the choices", () => option() !== undefined);
  flushSync(() => {
    option()?.click();
  });
  await app.until("the setting", () => settings.pluginOptions?.["aperture/way-out"] === NIMBUS);
});

const token = () =>
  [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find(({ textContent }) =>
    textContent.includes("hub-token"),
  );
const form = () => document.querySelector("[role=dialog] form")?.textContent ?? "";

it("asks for a token where the address is that of a tunnel, and for a login otherwise", async () => {
  flushSync(() => {
    [...(proxiesPart()?.querySelectorAll("button") ?? [])]
      .find(({ textContent }) => textContent.trim().startsWith("Add"))
      ?.click();
  });
  await app.sees("New proxy");
  expect(form()).toContain("Login");
  write("Name", "hub");
  write("Address", "wss+yamux+socks5://hub.example/proxy/nimbus/tunnel");
  await app.until("the field for the token", () => form().includes("Token"));
  // It begins with none, or with a new one where the keychain is not known yet.
  press(/^Token: /);
  expect(form()).not.toContain("Login");
  await app.until("the token among the choices", () => token() !== undefined);
  flushSync(() => {
    token()?.click();
  });
  await app.until("the token in its field", () => form().includes("hub-token"));
  press("Test");
  await app.until("it to be tried", () => tried.length === 2);
  expect(tried[1]).toMatchObject({ credential: TOKEN });

  write("Address", "wss://hub.example/proxy/nimbus/tunnel");
  await app.until("the address in its field", () => input("Address").value.startsWith("wss://"));
  press("Add");
  // How it is written is said by the form, before anybody is asked.
  await app.until("the ways to write it", () => form().includes("wss+yamux+socks5://"));
  expect(proxies).toHaveLength(1);
});
