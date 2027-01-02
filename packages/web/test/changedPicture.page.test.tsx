import { afterwards, draw } from "./draw.ts";
import { views } from "./keptViews.ts";

import type { PicturePlace } from "@loft/domain/LineComment";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { ChangedPicture } from "@loft/plugin/kit/ChangedPicture";
import * as Effect from "effect/Effect";
import type { ComponentProps } from "react";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vite-plus/test";

type Props = Omit<ComponentProps<typeof ChangedPicture>, "pinning">;
const PINNING = { pins: [], onOpen: () => {}, onChoose: () => {} };
const FILE = { path: "art/map.png", from: null, kind: "Modified" } as const;

const until = (what: string, isSo: () => boolean) =>
  Effect.sync(isSo).pipe(
    waitUntil(what, (is: boolean) => is),
    Effect.runPromise,
  );

/** Draws one that somebody comes to later, with a server that answers so. */
function drawn(
  props: Props,
  answers: (path: string) => Response,
  person = views(),
  pinning: ComponentProps<typeof ChangedPicture>["pinning"] = PINNING,
) {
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
  const { place } = draw(
    <ViewsContext value={{ place: views(), person, tab: "one", path: [] }}>
      <ChangedPicture pinning={pinning} {...props} />
    </ViewsContext>,
  );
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

/** How a PNG of this size begins. */
const begun = (width: number, height: number, bytes = 2048) => {
  const header = new DataView(new ArrayBuffer(33));
  [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, width, height].forEach((word, place) => {
    header.setUint32(place * 4, word);
  });
  return new Response(header.buffer, { status: 206, headers: { "content-range": `bytes 0-32/${bytes}` } });
};

/** The one before is narrower and higher. */
const ofTwoSizes = (path: string) => (path === "/low" ? begun(100, 300) : begun(200, 150));

it("loads both sides only as somebody comes near, in the room that each takes", async () => {
  const shown = drawn({ file: FILE, pictures: { before: "/was", now: "/is" } }, (path) =>
    path === "/was" ? begun(64, 48) : begun(2100, 1449, 3_000_000),
  );
  expect(shown.asked).toEqual([]);
  expect(shown.place.querySelector("img")).toBeNull();
  expect(shown.captions()).toEqual(["Before", "After"]);

  shown.come();
  await until("both pictures", () => shown.place.querySelectorAll("img").length === 2);
  expect(shown.asked.toSorted()).toEqual(["/is bytes=0-65535", "/was bytes=0-65535"]);
  expect(shown.captions()).toEqual(["Before64 × 48 · 2.0 KB", "After2100 × 1449 · 2.9 MB"]);
  const rooms = [...shown.place.querySelectorAll("img")].map((image) => image.parentElement?.style.aspectRatio);
  expect(rooms).toEqual(["64 / 48", "2100 / 1449"]);
});

it("compares two pictures in the way that was chosen for another one, in one scale", async () => {
  const person = views();
  const pictures = { before: "/low", now: "/wide" };
  const first = drawn({ file: FILE, pictures }, ofTwoSizes, person);
  const press = (label: string) => {
    flushSync(() => {
      first.place.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click();
    });
  };
  first.come();
  await until("the ways", () => first.place.querySelector('[aria-label="Swipe"]') !== null);
  expect(first.place.querySelector("[role=slider]")).toBeNull();

  press("Swipe");
  const second = drawn({ file: FILE, pictures }, ofTwoSizes, person);
  const divider = second.place.querySelector<HTMLElement>("[role=slider]");
  expect(divider?.getAttribute("aria-valuenow")).toBe("50");
  const sizes = [...second.place.querySelectorAll("img")].map(({ style }) => [style.width, style.height]);
  expect(sizes).toEqual([
    ["50%", "100%"],
    ["100%", "50%"],
  ]);
  flushSync(() => {
    divider?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  });
  expect(divider?.getAttribute("aria-valuenow")).toBe("0");
});

it("gives a photo that was saved on its side the room that it takes when it is turned", async () => {
  const exif = "ffe10022 45786966 0000 49492a0008000000 0100 1201 0300 01000000 06000000 00000000";
  const frame = "ffc00011 08 0064 00c8 03 012200 021101 031101";
  const photo = Uint8Array.from(`ffd8 ${exif} ${frame} ffd9`.replaceAll(" ", "").match(/../g) ?? [], (byte) =>
    Number.parseInt(byte, 16),
  );
  const shown = drawn({ file: { ...FILE, kind: "Added" }, pictures: { now: "/photo" } }, () => new Response(photo));
  shown.come();
  await until("the picture", () => shown.place.querySelector("img") !== null);
  expect(shown.captions()).toEqual(["Added100 × 200"]);
});

it("offers no way to compare what is there on one side alone", async () => {
  const person = views();
  const shown = drawn({ file: { ...FILE, kind: "Added" }, pictures: { now: "/new" } }, () => begun(64, 48), person);
  shown.come();
  await until("the picture", () => shown.place.querySelector("img") !== null);
  expect(shown.place.querySelector('[aria-label="Swipe"]')).toBeNull();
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
  expect(shown.place.querySelector("script, object, embed, iframe, svg:not(.lucide)")).toBeNull();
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
  const shown = drawn({ file: FILE, pictures: { now: "/pointer" }, stored }, () => ofSize(129));
  shown.come();
  await until("the words", () => shown.place.querySelector("figure p") !== null);
  expect(shown.place.querySelector("figure p")?.textContent).toBe("Only its Git LFS pointer is there");
  expect(shown.captions()).toEqual(["After4.0 KB"]);
});

it("has the picture once Git LFS has fetched it, which is at the address of its pointer", async () => {
  const props = { file: FILE, pictures: { now: "/fetched" }, stored: { now: { oid: "1".repeat(64), size: 4096 } } };
  const before = drawn(props, () => ofSize(129));
  before.come();
  await until("the words", () => before.place.querySelector("figure p") !== null);

  const after = drawn(props, () => begun(64, 48, 4096));
  after.come();
  await until("the picture", () => after.place.querySelector("img") !== null);
  expect(after.captions()).toEqual(["After64 × 48 · 4.0 KB"]);
});

it("goes by the size that Git LFS tells where the host tells none", async () => {
  const stored = { now: { oid: "1".repeat(64), size: 50 * 1024 * 1024 } };
  const shown = drawn({ file: FILE, pictures: { now: "/map" }, stored }, () => new Response("x"));
  shown.come();
  await until("the words", () => shown.place.querySelector("figure p") !== null);
  expect(shown.place.querySelector("figure p")?.textContent).toBe("It is too large to show here");
  expect(shown.place.querySelector("img")).toBeNull();
});

/** Where a mouse presses the picture, in shares of its room. */
const pressAt = (place: HTMLElement, x: number, y: number, { of = 0 } = {}) => {
  const surface = [...place.querySelectorAll<HTMLElement>('[aria-label^="Comment on a place"]')][of];
  if (surface !== undefined) {
    surface.getBoundingClientRect = () => new DOMRect(10, 20, 100, 200);
  }
  flushSync(() => {
    surface?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail: 1, clientX: 10 + x * 100, clientY: 20 + y * 200 }),
    );
  });
};

it("tells where a picture was pressed in its own pixels, and of which of both it is", async () => {
  const chosen: Array<PicturePlace> = [];
  const pinning = { ...PINNING, onChoose: (place: PicturePlace) => chosen.push(place) };
  const pictures = { before: "/low", now: "/wide" };
  const { place, come } = drawn({ file: FILE, pictures }, ofTwoSizes, views(), pinning);
  come();
  await until("both", () => place.querySelectorAll('[aria-label^="Comment on a place"]').length === 2);
  pressAt(place, 0.5, 0.1);
  pressAt(place, 0.5, 0.1, { of: 1 });
  flushSync(() => {
    place.querySelector<HTMLElement>('[aria-label="Swipe"]')?.click();
  });
  // Both are in a room of 200 × 300, with the divider in its middle.
  pressAt(place, 0.25, 0.9);
  pressAt(place, 0.75, 0.25);
  // There is nothing of the new one.
  pressAt(place, 0.75, 0.9);

  const [old, now] = [
    { side: "old", width: 100, height: 300 },
    { side: "new", width: 200, height: 150 },
  ];
  expect(chosen).toEqual([
    { ...old, x: 50, y: 30 },
    { ...now, x: 100, y: 15 },
    { ...old, x: 50, y: 270 },
    { ...now, x: 150, y: 75 },
  ]);
});

const pinAt = (key: string, number: number, side: "old" | "new", x: number) => ({
  key,
  number,
  isOutdated: false,
  place: { side, x, y: 60, width: 200, height: 150 },
});
const pins = (within: ParentNode) =>
  [...within.querySelectorAll<HTMLElement>('[aria-label^="Comment "]:not([aria-label^="Comment on"])')].map(
    (pin) => `${pin.textContent} ${pin.style.left}`,
  );

it("has a pin on its side in every way, unless the other picture is over it", async () => {
  const pinning = {
    ...PINNING,
    pins: [pinAt("one", 1, "old", 40), pinAt("two", 2, "new", 40), pinAt("three", 3, "new", 160)],
  };
  const pictures = { before: "/left", now: "/right" };
  const { place, come } = drawn({ file: FILE, pictures }, () => begun(200, 150), views(), pinning);
  come();
  await until("both", () => place.querySelectorAll('[aria-label^="Comment on a place"]').length === 2);
  const seen = [[...place.querySelectorAll("figure")].map(pins)];
  for (const way of ["Swipe", "Overlay", "Difference"]) {
    flushSync(() => {
      place.querySelector<HTMLElement>(`[aria-label="${way}"]`)?.click();
    });
    seen.push([pins(place)]);
  }
  expect(seen).toEqual([
    [["1 20%"], ["2 20%", "3 80%"]],
    [["1 20%", "3 80%"]],
    [["1 20%", "2 20%", "3 80%"]],
    [["1 20%", "2 20%", "3 80%"]],
  ]);
});

const slideTo = (place: HTMLElement, share: number) => {
  const range = place.querySelector<HTMLInputElement>('input[type="range"]');
  if (range !== null) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(range, String(share));
  }
  flushSync(() => {
    range?.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

it("takes a press for the picture that is seen, and has no pin of one that isn't", async () => {
  const chosen: Array<PicturePlace> = [];
  const pinning = {
    ...PINNING,
    pins: [pinAt("one", 1, "old", 40), pinAt("two", 2, "new", 160)],
    onChoose: (place: PicturePlace) => chosen.push(place),
  };
  const pictures = { before: "/seen", now: "/unseen" };
  const { place, come } = drawn({ file: FILE, pictures }, () => begun(200, 150), views(), pinning);
  come();
  await until("both", () => place.querySelectorAll('[aria-label^="Comment on a place"]').length === 2);
  flushSync(() => {
    place.querySelector<HTMLElement>('[aria-label="Overlay"]')?.click();
  });
  const seen = [0, 0.3, 1].map((share) => {
    slideTo(place, share);
    pressAt(place, 0.5, 0.5);
    return pins(place);
  });
  expect(chosen.map(({ side }) => side)).toEqual(["old", "old", "new"]);
  expect(seen).toEqual([["1 20%"], ["1 20%", "2 80%"], ["2 80%"]]);
});

it("doesn't put the pin of a picture that was deleted since on the one before", async () => {
  const gone = { ...pinAt("one", 1, "new", 40), isOutdated: true };
  const pinning = { ...PINNING, pins: [gone, pinAt("two", 2, "old", 160)] };
  const file = { ...FILE, kind: "Deleted" } as const;
  const { place, come } = drawn({ file, pictures: { before: "/was" } }, () => begun(200, 150), views(), pinning);
  come();
  await until("the picture", () => place.querySelector('[aria-label^="Comment on a place"]') !== null);
  expect(pins(place)).toEqual(["2 80%"]);
});

it("is commented on by keys alone, which move a cross", async () => {
  const chosen: Array<PicturePlace> = [];
  const pinning = { ...PINNING, onChoose: (place: PicturePlace) => chosen.push(place) };
  const file = { ...FILE, kind: "Added" } as const;
  const { place, come } = drawn({ file, pictures: { now: "/keys" } }, () => begun(200, 100), views(), pinning);
  come();
  await until("the picture", () => place.querySelector('[aria-label^="Comment on a place"]') !== null);
  const surface = place.querySelector<HTMLElement>('[aria-label^="Comment on a place"]');
  flushSync(() => {
    surface?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }));
    surface?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  });
  flushSync(() => {
    surface?.click();
  });
  expect(chosen).toEqual([{ side: "new", x: 120, y: 49, width: 200, height: 100 }]);
});
