import { allHere, calls, openApp, user } from "./app.ts";

import { ProjectId } from "@loft/domain/Project";
import type { Ask } from "@loft/domain/Request";
import { expect, it } from "vite-plus/test";

const app = await openApp(["tides"]);

const projectId = ProjectId.make("harbour");
const ASK: Ask = {
  _tag: "Approval",
  action: { kind: "tool.call", target: "pulls/comment", detail: "{}" },
  about: "2 pictures for acme/app#1: light.png (9 KB), shot.png (8 KB)",
  doubt: "acme/app is public: everybody can see these pictures.",
  pictures: [
    { name: "light.png", mark: "a", file: { projectId, place: null, path: "light mode.png" } },
    { name: "shot.png", mark: "b", file: null },
  ],
};

it("shows the pictures that go out, where they go, and which of them it can't show", async () => {
  app.say("tides", "running", [user("Tell them"), calls("call", "pulls__comment", {})]);
  app.ask("tides", "call", ASK);
  await app.open("tides");
  await app.sees("2 pictures for acme/app#1: light.png (9 KB), shot.png (8 KB)");
  await app.sees("acme/app is public: everybody can see these pictures.");
  const shown = allHere("main form img").map((one) => [one.getAttribute("alt"), one.getAttribute("src")]);
  expect(shown).toEqual([["light.png", expect.stringContaining("light%20mode.png")]]);
  expect(shown[0]?.[1]).toContain("harbour");
  await app.sees("Can't be shown here");
});
