import { AttachmentId } from "@loft/domain/Attachment";
import type { Attachment } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import type { ToolResultItem } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";

import { agent, calls, openApp, user } from "./app.ts";

// Images that calls showed to the agent, in the opened row of the call.

let app: Awaited<ReturnType<typeof openApp>>;

/** Its ID is its name here, by which the project has it too. */
const picture = (name: string): Attachment => ({ id: AttachmentId.make(name), name, mimeType: "image/png", size: 14 });
const pathOf = (name: string) => `/attachments/seen/2026-12-27/${name}`;
const resultOf = (callId: string, name: string, more: Partial<ToolResultItem> = {}): ToolResultItem => ({
  _tag: "ToolResult",
  callId: CallId.make(callId),
  name,
  text: "",
  answer: { start: 0, end: 0 },
  isError: false,
  ...more,
});
const isDrawn = (name: string) => document.querySelector(`img[alt="${name}"]`) !== null;

/** What the agent did is folded once it has answered, under how long that took. */
const unfold = () =>
  app.until("what it did", () => {
    const folds = [...document.querySelectorAll<HTMLElement>("button[aria-expanded=false]")];
    const fold = folds.findLast(({ textContent }) => / steps?\s*$/.test(textContent));
    fold?.click();
    return fold !== undefined;
  });

beforeAll(async () => {
  app = await openApp(["reading", "before", "script"], (server) => {
    server.answer("files.states", ({ ids }) =>
      ids.map((id) => ({ id, state: "Here" as const, size: 14, link: null, path: pathOf(id) })),
    );
    server.answer("files.list", () => [{ path: pathOf("pier.png"), kind: "file", size: 14, modifiedAt: 0 }]);
  });
});

it("shows an image that was read once its row is opened, and opens it over the page or in a tab", async () => {
  await app.open("reading");
  app.say("reading", "idle", [
    user("Look"),
    calls("r1", "read", { path: "/srv/pier.png" }),
    resultOf("r1", "read", { images: [picture("pier.png")] }),
    agent("I see it"),
  ]);
  await app.sees("I see it");
  await unfold();
  await app.sees("Read /srv/pier.png");
  expect(isDrawn("pier.png")).toBe(false);
  await app.press("Read /srv/pier.png");
  await app.until("the picture", () => isDrawn("pier.png"));
  expect(app.count("L1-1")).toBe(0);
  document.querySelector<HTMLElement>('button:has(> img[alt="pier.png"])')?.click();
  await app.press("Open in a tab");
  await app.until("its tab", () => app.tabs().some((tab) => tab.includes("pier.png")));
});

it("says of one from before that it was an image", async () => {
  await app.open("before");
  app.say("before", "idle", [
    user("Look"),
    calls("b1", "read", { path: "/srv/old.png" }),
    resultOf("b1", "read"),
    agent("I saw it"),
  ]);
  await app.sees("I saw it");
  await unfold();
  await app.press("Read /srv/old.png");
  await app.until("the word", () => app.count("Image") === 1);
  expect(app.count("L1-1")).toBe(0);
  expect(isDrawn("old.png")).toBe(false);
});

it("shows those of a script with the call that got them", async () => {
  const made = { name: "read", input: '{"path":"/srv/quay.png"}', state: "done", error: null } as const;
  await app.open("script");
  app.say("script", "idle", [
    user("Look"),
    calls("s1", "codemode", { code: "// Look around" }),
    resultOf("s1", "codemode", {
      calls: [{ ...made, callId: CallId.make("s1/c1"), images: [picture("quay.png")] }],
    }),
    agent("I looked"),
  ]);
  await app.sees("I looked");
  await unfold();
  await app.press("Look around · 1 call");
  await app.sees("read /srv/quay.png");
  expect(isDrawn("quay.png")).toBe(false);
  await app.press("read /srv/quay.png");
  await app.until("the picture", () => isDrawn("quay.png"));
});
