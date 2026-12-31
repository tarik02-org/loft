import { openApp } from "./app.ts";

import { CredentialRef } from "@loft/domain/Credential";
import { chainOf } from "@loft/domain/Permission";
import { ProjectId } from "@loft/domain/Project";
import { expect, it } from "vite-plus/test";

// Loft offers to always allow what a person allows by hand again and again, once nothing is asked in the thread.

const PARENT = ProjectId.make("project of Harbour");
const KEY = { kind: "credential.use", target: "loft/kubeconfig" } as const;
const chain = chainOf(KEY);
let isOffered = true;

const app = await openApp(["Harbour", "Tides"], (server) => {
  server.answer("requests.offer", ({ threadId }) =>
    isOffered && threadId === "Tides" ? { ...KEY, projectId: PARENT, chain } : null,
  );
  server.answer("requests.answerOffer", () => {
    isOffered = false;
  });
});

it("offers it above the message once the card is gone, and tells the server what was said", async () => {
  app.moveUnder("Tides", "Harbour");
  app.ask("Tides", "call", { _tag: "Approval", action: { ...KEY, detail: "" } });
  await app.open("Tides");
  await app.sees("Allow the agent to use loft/kubeconfig");
  expect(app.count("Always let agents")).toBe(0);
  await app.press("Allow");
  await app.sees("Always let agents use kubeconfig in Harbour?");
  await app.press("Yes");
  await app.misses("Always let agents");
  const [thing] = chain;
  expect(app.server.asked("requests.answerOffer")).toEqual([{ projectId: PARENT, thing, keep: true }]);
  expect(thing).toEqual({ _tag: "Credential", ref: CredentialRef.make(KEY.target) });
});
