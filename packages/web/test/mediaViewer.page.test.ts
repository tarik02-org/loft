import { agent, allHere, openApp, user } from "./app.ts";

import { AttachmentId } from "@loft/domain/Attachment";
import type { Attachment } from "@loft/domain/Attachment";
import { beforeAll, expect, it } from "vite-plus/test";

// The pictures and videos of a thread, one after the other over the page.

let app: Awaited<ReturnType<typeof openApp>>;

const file = (name: string, mimeType = "image/png"): Attachment => ({
  id: AttachmentId.make(name),
  name,
  mimeType,
  size: 14,
});
const viewer = () => allHere("[role=dialog]")[0];
const title = () => viewer()?.querySelector("h2")?.textContent;
const place = () => viewer()?.querySelector("[aria-live]")?.textContent;
const shown = () => viewer()?.querySelector("[data-slide]:not([inert])");
const buttonOf = (name: string) =>
  document.querySelector<HTMLElement>(`main button:has(> img[alt="${name}"])`) ?? undefined;
const pressKey = (key: string) =>
  document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

const open = async (name: string) => {
  await app.until(name, () => buttonOf(name) !== undefined);
  buttonOf(name)?.focus();
  buttonOf(name)?.click();
  await app.until("the viewer", () => title() === name);
  // It is drawn a frame before it has the focus, and with that the keys.
  await app.until("the focus in the viewer", () => viewer()?.contains(document.activeElement) === true);
};

beforeAll(async () => {
  app = await openApp(["harbour"], (server) => {
    server.answer("files.states", ({ ids }) =>
      ids.map((id) => ({ id, state: "Here" as const, size: 14, link: null, path: null })),
    );
    // One that this device has not read, far above all that is on the page.
    server.answer("threads.media", () =>
      ["old.png", "pier.png", "quay.png", "boats.webm"].map((name, index) => ({
        place: { _tag: "Text" as const, position: index + 1 },
        file: file(name, name.endsWith("webm") ? "video/webm" : "image/png"),
      })),
    );
  });
  app.say("harbour", "idle", [
    user("Look", { attachments: [file("pier.png"), file("notes.txt", "text/plain")] }),
    agent("And there?"),
    user("There", { attachments: [file("quay.png"), file("boats.webm", "video/webm")] }),
  ]);
  await app.open("harbour");
});

it("goes through all of the thread by the keys, also what is not read here, and ends where it was", async () => {
  await open("pier.png");
  await app.until("all of them", () => place()?.includes("2 of 4") === true);
  pressKey("ArrowLeft");
  await app.until("the one before", () => title() === "old.png");
  pressKey("ArrowLeft");
  pressKey("End");
  await app.until("the last", () => title() === "boats.webm");
  expect(shown()?.querySelector("video")?.getAttribute("src")).toBe("/api/attachments/boats.webm");
  pressKey("Escape");
  await app.until("the page", () => viewer() === undefined);
  expect(document.activeElement).toBe(buttonOf("pier.png"));
});

it("says in its place why one can't be shown, and goes on to the next", async () => {
  app.server.files.delete("/api/attachments/pier.png");
  await open("pier.png");
  shown()?.querySelector("img")?.dispatchEvent(new Event("error"));
  await app.until("why", () => shown()?.textContent.includes("This file no longer exists") === true);
  await app.press("Next");
  await app.until("the next", () => title() === "quay.png");
  expect(shown()?.querySelector("img")?.getAttribute("src")).toBe("/api/attachments/quay.png");
  await app.press("Close");
  await app.until("the page", () => viewer() === undefined);
});
