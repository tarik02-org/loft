import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";

import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import type { FoundCluster, SaveCluster } from "@loft/plugin-kubernetes/Cluster";
import { ClusterId } from "@loft/plugin-kubernetes/Cluster";
import { KubernetesRpcs } from "@loft/plugin-kubernetes/KubernetesRpcs";
import type { NonEmptyReadonlyArray } from "effect/Array";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// What somebody pastes of a kubeconfig becomes a form that they look at: nothing is connected, and no token kept, before
// they save that.

const TOKEN = "a-token-of-the-kubeconfig";
const FOUND: NonEmptyReadonlyArray<FoundCluster> = [
  {
    name: "admin@home",
    address: "https://10.0.0.1:6443",
    ca: null,
    serverName: null,
    token: TOKEN,
    notes: [],
  },
  {
    name: "pier",
    address: "https://pier.example",
    ca: null,
    serverName: null,
    token: null,
    notes: ["It signs in with a program"],
  },
];
const saved: Array<SaveCluster> = [];
const kept: Array<unknown> = [];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (loft) => {
    loft.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("kubernetes"), name: "Kubernetes" }]]);
    loft.answer("credentials.list", () => ({ stores: [OWN_STORE], credentials: [] }));
    loft.answer("credentials.create", (given) => {
      kept.push(given);
      return CredentialRef.make(`${given.store}/${given.name}`);
    });
    loft.answerFor("kubernetes", KubernetesRpcs, {
      clusters: () => [],
      ways: () => [],
      readConfig: () => FOUND,
      saveCluster: ({ newId = "", ...said }) => {
        saved.push(said);
        return { ...said, id: ClusterId.make(newId) };
      },
    });
  });
  window.history.pushState(null, "", "/connections?section=clusters");
  await app.until("what can be connected", () => document.body.textContent.includes("From a kubeconfig"));
});

const dialog = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")].at(-1);
const field = (name: string) =>
  dialog()?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`input[name=${name}], textarea[name=${name}]`);
const click = (name: string) => {
  const button = [...(dialog()?.querySelectorAll<HTMLElement>("button") ?? [])].find((one) => one.textContent === name);
  flushSync(() => {
    button?.click();
  });
};

it("fills in the form from a kubeconfig, and keeps nothing before somebody saves it", async () => {
  await app.press("Connect From a kubeconfig");
  await app.until("the field", () => field("config") !== undefined && field("config") !== null);
  flushSync(() => {
    const config = field("config");
    if (config) {
      typeInto(config, "a kubeconfig");
    }
  });
  click("Continue");
  await app.until("its contexts", () => dialog()?.textContent.includes("Context") === true);
  click("Continue");
  await app.until("the form", () => Boolean(field("address")));
  expect(field("address")?.value).toBe("https://10.0.0.1:6443");
  expect([saved, kept]).toEqual([[], []]);

  expect(field("credential\\.value")?.value).toBe(TOKEN);

  click("Save");
  await app.until("it to be saved", () => saved.length > 0);
  expect(saved).toMatchObject([
    { name: "admin-home", address: "https://10.0.0.1:6443", credential: CredentialRef.make("loft/admin-home-token") },
  ]);
  expect(JSON.stringify(saved)).not.toContain(TOKEN);
  expect(JSON.stringify(kept)).toContain(TOKEN);
});
