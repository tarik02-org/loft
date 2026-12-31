import { openApp, user } from "./app.ts";

import { AttachmentId } from "@loft/domain/Attachment";
import { says } from "@loft/client/testing/turns";
import { expect, it } from "vite-plus/test";

const app = await openApp(["tides"], (server) => {
  server.answer("files.states", ({ ids }) =>
    ids.map((id) => ({ id, state: "Here" as const, size: 14, link: null, path: `/attachments/${id}` })),
  );
});

/** What stands over a message that was only passed on. */
const heads = () =>
  [...document.querySelectorAll("time")].map((time) => [time.parentElement?.textContent ?? "", time.dateTime] as const);

it("says over a forwarded message whose it was and when, also over a file without words", async () => {
  const at = Date.UTC(2026, 0, 1, 10, 20);
  const anna = {
    service: "telegram",
    place: "telegram.org",
    placeName: "Telegram",
    id: "502",
    handle: "anna_k",
    name: "Anna Kirk",
  };
  const from = { name: "Tides", url: "https://t.me/tides/7" };
  const song = { id: AttachmentId.make("song"), name: "song.mp3", mimeType: "audio/mpeg", size: 14 };
  app.say("tides", "idle", [
    user("> Pay me", { forwarded: { writer: anna, from, at } }),
    says("I see."),
    user("", { forwarded: { name: "Robin", from: { url: "https://acme.slack.com/p1" }, at }, attachments: [song] }),
    says("A song."),
  ]);
  await app.open("tides");
  await app.sees("A song.");
  await app.sees("song.mp3");
  const [first, second] = heads();
  expect(first?.[0]).toContain("Forwarded from");
  expect(first?.[0]).toMatch(/Anna Kirk *Telegram(?!, Telegram)/);
  expect(second?.[0]).toContain("Robin");
  expect([first?.[1], second?.[1]]).toEqual(["2026-01-01T10:20:00.000Z", "2026-01-01T10:20:00.000Z"]);
  expect(document.querySelector('a[href="https://t.me/tides/7"]')?.textContent).toBe("Tides");
  expect(document.querySelector('a[href="https://acme.slack.com/p1"]')?.textContent).toBe("Show original");
});
