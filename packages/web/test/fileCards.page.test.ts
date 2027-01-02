import { allHere, openApp, user } from "./app.ts";

import { AttachmentId } from "@loft/domain/Attachment";
import type { Attachment } from "@loft/domain/Attachment";
import { beforeAll, beforeEach, expect, it, vi } from "vite-plus/test";

// Files in a conversation: what a press on one does, and on the arrow at its end.

let app: Awaited<ReturnType<typeof openApp>>;
const saved: Array<string> = [];

/** Its ID is its name here, by which the project has it too. */
const file = (name: string, mimeType = "text/plain"): Attachment => ({
  id: AttachmentId.make(name),
  name,
  mimeType,
  size: 14,
});
const pathOf = (name: string) => `/attachments/${name}`;

beforeAll(async () => {
  app = await openApp(["scopes", "archives", "gone", "pictures", "drawings", "back", "videos"], (server) => {
    server.answer("files.states", ({ ids }) =>
      ids.map((id) => ({ id, state: "Here" as const, size: 14, link: null, path: pathOf(id) })),
    );
    server.answer("files.list", () =>
      [
        ...["scopes.txt", "pier.png", "small.svg"].map((name) => ({ name, size: 14 })),
        { name: "large.svg", size: 600 * 1024 },
      ].map(({ name, size }) => ({ path: pathOf(name), kind: "file", size, modifiedAt: 0 })),
    );
    for (const name of ["small.svg", "large.svg"]) {
      server.files.set(`/api/projects/project of drawings/file?path=${pathOf(name)}`, "<svg/>");
      server.files.set(`/api/attachments/${name}`, "<svg/>");
    }
    server.files.set(`/api/projects/project of scopes/file?path=${pathOf("scopes.txt")}`, "read:jira-work");
    for (const name of ["scopes.txt", "boats.zip", "pier.MP4"]) {
      server.files.set(`/api/attachments/${name}`, "read:jira-work");
    }
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download);
  });
});
beforeEach(() => {
  saved.length = 0;
});
const show = async (name: string, attachments: ReadonlyArray<Attachment>) => {
  app.say(name, "idle", [user("Look at this.", { attachments })]);
  await app.open(name);
};

it("opens a text in a tab that only shows it, and downloads it by the arrow", async () => {
  await show("scopes", [file("scopes.txt")]);
  await app.touch("Download scopes.txt");
  await app.until("the file on the disk", () => saved.length === 1);
  expect(saved).toEqual(["scopes.txt"]);
  expect(app.tabs()).toHaveLength(1);
  await app.touch("scopes.txt");
  await app.sees("read:jira-work");
  expect(app.tabs()).toHaveLength(2);
  // Lines of a text to read, and no editor.
  expect(document.querySelector('code[data-anchor="1"]')?.textContent).toBe("read:jira-work");
  expect(saved).toHaveLength(1);
});

it("downloads by a press what no tab can show", async () => {
  await show("archives", [file("boats.zip", "application/octet-stream")]);
  await app.touch("boats.zip");
  await app.until("the file on the disk", () => saved.length === 1);
  expect(app.tabs().join(" ")).not.toContain("boats.zip");
  expect(document.querySelector('[aria-label="Download boats.zip"]')).toBeNull();
});

it("goes back to the conversation where somebody does so right after they opened a file from it", async () => {
  await show("back", [file("scopes.txt")]);
  await app.touch("scopes.txt");
  await app.open("back");
  await app.sees("Look at this.");
  expect(app.tabs()).toHaveLength(2);
});

it("plays videos in the thread and still downloads one saved without its type", async () => {
  await show("videos", [file("boats.webm", "video/webm"), file("pier.MP4", "application/octet-stream")]);
  await app.sees("Look at this.");
  for (const name of ["boats.webm", "pier.MP4"]) {
    const video = document.querySelector(`video[aria-label="${name}"]`);
    expect(video?.getAttribute("src")).toBe(`/api/attachments/${name}`);
    expect(video?.matches('video[playsinline][preload="metadata"]:not([autoplay])')).toBe(true);
  }
  // With controls of our own, and not those of the browser.
  await app.until("the player", () => allHere('[aria-label="boats.webm"] [aria-label="Play"]').length === 1);
  expect(document.querySelector("video[controls]")).toBeNull();
  await app.touch("Download pier.MP4");
  await app.until("the video on disk", () => saved.length === 1);
  expect(saved).toEqual(["pier.MP4"]);
  const player = document.querySelector("video");
  await player?.play();
  expect(player?.paused).toBe(false);
  await app.open("archives");
  await app.until("playback to stop in the hidden thread", () => player?.paused === true);
});

it("opens a picture in a tab too, with `Mod`", async () => {
  await show("pictures", [file("pier.png", "image/png")]);
  await app.until("the picture", () => document.querySelector('img[alt="pier.png"]') !== null);
  document
    .querySelector('button:has(> img[alt="pier.png"])')
    ?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
  await app.until("its tab", () => app.tabs().some((tab) => tab.includes("pier.png")));
  await app.until("the picture in it", () =>
    [...document.querySelectorAll<HTMLImageElement>('img[alt="pier.png"]')].some(({ src }) =>
      src.includes("/api/projects/"),
    ),
  );
  expect(saved).toEqual([]);
});

it("says of a file that is gone by now that it is", async () => {
  await show("gone", [file("old.txt")]);
  await app.touch("old.txt");
  await app.sees("This file no longer exists.");
  expect(saved).toEqual([]);
});

const drawn = (name: string) =>
  allHere("main img")
    .map((one) => one.getAttribute("src") ?? "")
    .some((src) => src.includes("file?path=") && decodeURIComponent(src).includes(name));

it("shows a drawing whose text is too long to be read, also to who has chosen the source", async () => {
  await show("drawings", [file("small.svg"), file("large.svg")]);
  await app.touch("small.svg");
  await app.until("the small one", () => drawn("small.svg"));
  await app.press("Source");
  await app.until("its text", () => !drawn("small.svg"));
  await app.open("drawings");
  await app.touch("large.svg");
  await app.sees("This file is too long to show here.");
  await app.press("Source");
  await app.until("the large one", () => drawn("large.svg"));
  expect(app.count("This file is too long to show here.")).toBe(0);
});
