import { AttachmentId } from "@loft/domain/Attachment";
import type { UserItem } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";

import { agent, openApp } from "./app.ts";

// What people said in a chat, in the opened row by which the agent was told of it.

let app: Awaited<ReturnType<typeof openApp>>;
const SHOT = { id: AttachmentId.make("shot.png"), name: "shot.png", mimeType: "image/png" };
const anna = { service: "quay", place: "harbour", id: "u-anna", name: "Anna" };
const heard: UserItem = {
  _tag: "User",
  text: "Most of it needs nothing of you.",
  from: "automation",
  note: "2 messages in #Support",
  before: [
    { writer: anna, text: "Look yourself", at: Date.UTC(2020, 0, 5, 12), files: [SHOT] },
    { writer: anna, text: "", at: Date.UTC(2020, 1, 7, 12), files: [{ name: "log.txt", mimeType: "text/plain" }] },
  ],
  attachments: [{ ...SHOT, size: 14 }],
};

beforeAll(async () => {
  app = await openApp(["support"], (server) => {
    server.answer("files.states", ({ ids }) =>
      ids.map((id) => ({ id, state: "Here" as const, size: 14, link: null, path: `/attachments/${id}` })),
    );
  });
});

it("shows the person what was said, when, and with which files, and nothing of what the agent is told of it", async () => {
  await app.open("support");
  app.say("support", "idle", [heard, agent("Seen.")]);
  // The time of the row is a part of what it says.
  await app.until("the row", () => {
    const rows = [...document.querySelectorAll<HTMLElement>("[role=button][aria-expanded=false]")];
    const row = rows.find(({ textContent }) => textContent.startsWith("2 messages in #Support"));
    row?.click();
    return row !== undefined;
  });
  await app.sees("Look yourself");
  const lines = [...document.querySelectorAll("li")].filter(({ textContent }) => textContent.startsWith("Anna"));
  expect(lines.map((line) => line.querySelector("img")?.alt)).toEqual(["shot.png", undefined]);
  expect(lines[1]?.textContent).toContain("log.txt");
  // The day stands there as the browser writes days.
  expect(lines.map(({ textContent }) => /1\D5|5\D1/.test(textContent))).toEqual([true, false]);
  expect(document.body.textContent).not.toContain("needs nothing of you");
});
