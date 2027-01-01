import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { PluginTopic } from "@loft/domain/Change";
import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { AccountId, ForgeKind } from "@loft/plugin-coding/contract/Forge";
import { expect, it } from "vite-plus/test";

const account = {
  id: AccountId.make("mira"),
  kind: ForgeKind.make("github"),
  address: "https://github.com",
  credential: CredentialRef.make("loft/github"),
  name: "mira",
  person: { login: "mira", name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
};

let watching = 1;
let retried: AccountId | undefined;
const app = await openApp(["Sea"], (server) => {
  server.answer("plugins.watch", () => [[coding]]);
  server.answerFor("coding", CodingRpcs, {
    hosts: () => [
      [
        {
          kind: account.kind,
          name: "GitHub",
          logo: "",
          address: account.address,
          pages: [],
          service: ServiceId.make("github"),
          can: ["code" as const],
        },
      ],
    ],
    accounts: () => ({ accounts: [account], sites: [] }),
    links: () => [],
    statuses: () => [],
    look: () => undefined,
    pullUpdates: () =>
      retried === undefined
        ? { watching: 1, streams: 0, canRetry: true, retryAt: Date.now() + 60_000 }
        : { watching, streams: watching, canRetry: false },
    retryEvents: ({ id }) => {
      retried = id;
    },
  });
});

const words = () => document.querySelector("[role=dialog]")?.textContent ?? "";

it("shows the fallback in the account and retries without leaving its dialog", async () => {
  window.history.pushState(null, "", "/connections?section=coding");
  await app.until("connections", () => document.querySelector("[data-anchor=connections]") !== null);
  await app.press("GitHub");
  await app.until("the polling fallback", () => words().includes("Polling"));
  expect(words()).toContain("Event Streams unavailable");
  await app.press("Retry now");
  await app.until("the event stream", () => words().includes("Event Streams + polling"));
  expect(retried).toBe(account.id);
  expect(words()).not.toContain("Retry now");

  watching = 0;
  app.server.tell("changes.watch", [[PluginTopic.make("coding/statuses")]]);
  await app.until("no watches", () => words().includes("Not watching any pull requests"));
});
