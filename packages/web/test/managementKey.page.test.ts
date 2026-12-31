import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import { GivenProviderName } from "@loft/domain/Provider";
import type { Provider } from "@loft/domain/Provider";
import { CpaRpcs } from "@loft/plugin-cpa/CpaRpcs";
import type { ManagementKey } from "@loft/plugin-cpa/CpaRpcs";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// The key for the management of a CLIProxyAPI, in the menu of the provider that it is.

const provider: Provider = {
  name: GivenProviderName.make("gateway"),
  baseUrl: "http://cpa.example:8317",
  protocol: null,
  credential: null,
  ownsKey: false,
  headers: [],
  offersAll: true,
  variable: null,
  models: [],
};

let keys: ReadonlyArray<ManagementKey> = [
  { provider: "gateway", credential: CredentialRef.make("loft/gateway-management") },
];
let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("providers.list", () => [provider]);
    server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("cpa"), name: "CLIProxyAPI" }]]);
    server.answerFor("cpa", CpaRpcs, {
      keys: () => keys,
      remove: () => {
        keys = [];
      },
    });
  });
  await app.open("tides");
});

/**
 * What is in front, by its name. The settings are a dialog, the form lies over them as another one, and a menu that can be
 * searched is one too. So the last one that is called so is meant.
 */
const inFront = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=dialog] button, [role=dialog] [role=menuitem]")].findLast(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === name,
  );
const pressInFront = async (name: string) => {
  await app.until(`${name} in front`, () => inFront(name) !== undefined);
  flushSync(() => {
    inFront(name)?.click();
  });
};
const removed = () => app.server.heard().filter(({ tag }) => tag === "cpa/remove");

it("has the key of a provider in its menu, and takes it off there", async () => {
  window.history.pushState(null, "", "/threads/tides?settings=apis");
  await app.until("the provider", () => document.querySelector('[data-setting="gateway"]') !== null);
  await app.press("More for gateway");
  await app.press("Management key…");
  await pressInFront("Key: gateway-management");
  await pressInFront("None");
  await app.until("none to be chosen", () => inFront("Key: None") !== undefined);
  await pressInFront("Save");
  await app.until("the key to be gone", () => removed().length === 1);
  expect(removed()[0]?.payload).toEqual({ provider: "gateway" });
});
