import { afterwards, draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { ChangedPicture } from "@loft/plugin/kit/ChangedPicture";
import * as Effect from "effect/Effect";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";

type Props = ComponentProps<typeof ChangedPicture>;
const FILE = { path: "art/map.png", from: null, kind: "Modified" } as const;

const until = (what: string, isSo: () => boolean) =>
  Effect.sync(isSo).pipe(
    waitUntil(what, (is: boolean) => is),
    Effect.runPromise,
  );

/** Draws one that somebody comes to later, with a server that answers so. */
function drawn(props: Props, answers: (path: string) => Response) {
  const near: Array<() => void> = [];
  const asked: Array<string> = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(told: IntersectionObserverCallback) {
        // SAFETY: nothing else of an entry is looked at.
        const entries = [{ isIntersecting: true }] as unknown as Array<IntersectionObserverEntry>;
        near.push(() => {
          told(entries, {} as IntersectionObserver);
        });
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", (url: URL | string, init?: RequestInit) => {
    const { pathname } = new URL(url, window.location.href);
    asked.push(`${pathname} ${new Headers(init?.headers).get("range")}`);
    return Promise.resolve(answers(pathname));
  });
  afterwards(() => {
    vi.unstubAllGlobals();
  });
  const { place } = draw(<ChangedPicture {...props} />);
  return {
    place,
    asked,
    come: () => {
      for (const tell of near) {
        tell();
      }
    },
    captions: () => [...place.querySelectorAll("figcaption")].map(({ textContent }) => textContent),
  };
}

const ofSize = (bytes: number) =>
  new Response("x", { status: 206, headers: { "content-range": `bytes 0-0/${bytes}` } });

it("loads both sides only as somebody comes near, and says how large each is", async () => {
  const shown = drawn({ file: FILE, pictures: { before: "/was", now: "/is" } }, (path) =>
    path === "/was" ? ofSize(2048) : new Response("x", { headers: { "content-length": "3000000" } }),
  );
  expect(shown.asked).toEqual([]);
  expect(shown.place.querySelector("img")).toBeNull();
  expect(shown.captions()).toEqual(["Before", "After"]);

  shown.come();
  await until("both pictures", () => shown.place.querySelectorAll("img").length === 2);
  expect(shown.asked.toSorted()).toEqual(["/is bytes=0-0", "/was bytes=0-0"]);
  for (const image of shown.place.querySelectorAll("img")) {
    Object.defineProperties(image, { naturalWidth: { value: 64 }, naturalHeight: { value: 48 } });
    image.dispatchEvent(new Event("load"));
  }
  await until("their sizes", () => shown.captions()[0] !== "Before2.0 KB");
  expect(shown.captions()).toEqual(["Before64 × 48 · 2.0 KB", "After64 × 48 · 2.9 MB"]);
});

it("loads none that is too large, and says why one is not there", async () => {
  const shown = drawn({ file: FILE, pictures: { before: "/gone", now: "/large" } }, (path) =>
    path === "/large" ? ofSize(300_000_000) : new Response("harbor is off", { status: 503 }),
  );
  shown.come();
  await until("both words", () => shown.place.querySelectorAll("figure p").length === 2);
  expect([...shown.place.querySelectorAll("figure p")].map(({ textContent }) => textContent)).toEqual([
    "harbor is off",
    "It is too large to show here",
  ]);
  expect(shown.place.querySelector("img")).toBeNull();
});

it("shows a drawing of a stranger only as a picture, which runs nothing of it", async () => {
  const hostile = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>';
  const shown = drawn(
    { file: { ...FILE, path: "logo.svg", kind: "Added" }, pictures: { now: "/logo" } },
    () => new Response(hostile, { status: 200 }),
  );
  shown.come();
  await until("the picture", () => shown.place.querySelector("img") !== null);
  expect(shown.place.querySelector("img")?.getAttribute("src")).toBe("/logo");
  expect(shown.place.querySelector("script, object, embed, iframe, svg")).toBeNull();
  expect(shown.place.innerHTML).not.toContain("alert");
  shown.place.querySelector("img")?.dispatchEvent(new Event("load"));
  // Browsers make up how many pixels it has.
  expect(shown.captions()).toEqual(["Added"]);
});

it("plays a sound, and has any other file be saved, with its size", async () => {
  const shown = drawn(
    { file: { ...FILE, path: "bell.mp3", from: "bell.pdf" }, pictures: { before: "/pdf", now: "/mp3" } },
    () => ofSize(2048),
  );
  shown.come();
  await until(
    "both",
    () => shown.place.querySelector("video") !== null && shown.place.querySelector("button") !== null,
  );
  expect(shown.place.querySelector("video")?.getAttribute("src")).toBe("/mp3");
  expect(shown.place.querySelector('[aria-label="Download before: bell.pdf"]')).not.toBeNull();
  expect(shown.place.querySelector("img, iframe, embed, object")).toBeNull();
  expect(shown.captions()).toEqual(["BeforePDF · 2.0 KB", "After2.0 KB"]);
});

it("doesn't take the pointer of Git LFS for the picture", async () => {
  const stored = { now: { oid: "1".repeat(64), size: 4096 } };
  const shown = drawn({ file: FILE, pictures: { now: "/map" }, stored }, () => ofSize(129));
  shown.come();
  await until("the words", () => shown.place.querySelector("figure p") !== null);
  expect(shown.place.querySelector("figure p")?.textContent).toBe("Only its Git LFS pointer is there");
  expect(shown.captions()).toEqual(["After4.0 KB"]);
});

it("goes by the size that Git LFS tells where the host tells none", async () => {
  const stored = { now: { oid: "1".repeat(64), size: 50 * 1024 * 1024 } };
  const shown = drawn({ file: FILE, pictures: { now: "/map" }, stored }, () => new Response("x"));
  shown.come();
  await until("the words", () => shown.place.querySelector("figure p") !== null);
  expect(shown.place.querySelector("figure p")?.textContent).toBe("It is too large to show here");
  expect(shown.place.querySelector("img")).toBeNull();
});
