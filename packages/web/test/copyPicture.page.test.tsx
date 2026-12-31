import { afterwards, draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { LinkMenu } from "@loft/ui/LinkMenu";
import { copyPicture, pictureNamed, wholePicture } from "@loft/ui/pictures";
import { Toasts } from "@loft/ui/toasts";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { copyPictureHere } from "#/dock/selectingIn.ts";

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const CHART = "/api/files/chart";
const GONE = "/api/files/gone";
const BROKEN = "/api/files/broken";
const ELSEWHERE = "https://pictures.example.com/tide.png";

let copied: Array<ReadonlyArray<number>> = [];

beforeEach(() => {
  copied = [];
  vi.stubGlobal("fetch", (address: URL | string) => {
    const { pathname, origin } = new URL(address);
    return origin !== window.location.origin
      ? Promise.reject(new TypeError("Failed to fetch"))
      : Promise.resolve(
          pathname === CHART
            ? new Response(PNG, { headers: { "content-type": "image/png" } })
            : new Response(null, { status: pathname === BROKEN ? 500 : 404 }),
        );
  });
  // A browser waits for what was promised to it, and says nothing of why it did not come.
  vi.stubGlobal(
    "ClipboardItem",
    class {
      readonly types: Readonly<Record<string, Promise<Blob>>>;
      constructor(types: Readonly<Record<string, Promise<Blob>>>) {
        this.types = types;
      }
    },
  );
  const write = ([item]: ReadonlyArray<{ readonly types: Readonly<Record<string, Promise<Blob>>> }>) =>
    Promise.resolve(item?.types["image/png"]).then(
      (blob) => blob?.arrayBuffer().then((bytes) => void copied.push([...new Uint8Array(bytes)])),
      () => Promise.reject(new DOMException("Nothing was written.", "NotAllowedError")),
    );
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
  afterwards(() => {
    vi.unstubAllGlobals();
  });
});

const until = <A,>(says: string, look: () => A, isIt: (now: A) => boolean) =>
  Effect.runPromise(Effect.sync(look).pipe(waitUntil(says, isIt)));
const pageSays = () => document.body.textContent;
const entries = () => [...document.querySelectorAll('[role="menuitem"]')].map(({ textContent }) => textContent);

/** What the right button brings on that, and whether the browser's own menu was held back. */
const rightClick = (on: Element | null, options: PointerEventInit = {}) => {
  const event = new PointerEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    button: 2,
    pointerType: "mouse",
    ...options,
  });
  flushSync(() => {
    on?.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

it("has one menu for pictures, with that of the link which they are in", async () => {
  const { place } = draw(
    <>
      <LinkMenu />
      <img id="alone" src={CHART} alt="" {...pictureNamed("chart.png")} />
      <a href="https://example.com/tides">
        <img id="linked" src={CHART} alt="" {...pictureNamed("chart.png")} />
      </a>
      <img id="mark" src={CHART} alt="" />
    </>,
  );
  expect(rightClick(place.querySelector("#mark"))).toBe(false);
  expect(rightClick(place.querySelector("#alone"), { shiftKey: true })).toBe(false);
  // A phone has its own, with the same in it.
  expect(rightClick(place.querySelector("#alone"), { pointerType: "touch" })).toBe(false);
  expect(rightClick(place.querySelector("#alone"))).toBe(true);
  expect(await until("the menu", entries, (all) => all.length > 0)).toEqual(["Copy image", "Download"]);
  expect(rightClick(place.querySelector("#linked"))).toBe(true);
  expect(await until("the other menu", entries, (all) => all.length > 2)).toEqual([
    "Open in browser",
    "Copy link address",
    "Copy image",
    "Download",
  ]);
});

it("copies a picture, and says why not where it cannot", async () => {
  draw(<Toasts />);
  const ended: Array<boolean> = [];
  const copy = (url: string) => {
    copyPicture(url, (isCopied) => void ended.push(isCopied));
  };
  copy(CHART);
  await until(
    "the picture",
    () => copied.length,
    (count) => count === 1,
  );
  expect(copied).toEqual([[...PNG]]);
  copy(GONE);
  await until("why", pageSays, (all) => all.includes("Couldn't copy the image: it's no longer there"));
  copy(BROKEN);
  await until("why", pageSays, (all) => all.includes("Couldn't copy the image: the server answered 500"));
  copy(ELSEWHERE);
  await until("why", pageSays, (all) => all.includes("Couldn't copy the image: its website doesn't allow it"));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  copy(CHART);
  await until("why", pageSays, (all) => all.includes("Couldn't copy the image: the browser allows it only over HTTPS"));
  expect(ended).toEqual([true, false, false, false, false]);
  expect(copied).toHaveLength(1);
});

it("copies the picture in front by the key, where nothing is selected", async () => {
  const { place } = draw(
    <main>
      <div className="dv-render-overlay" id="conversation">
        <p data-conversation="">High water at noon</p>
        <img src={GONE} alt="" {...pictureNamed("gone.png")} />
      </div>
      <div className="dv-render-overlay" id="file">
        <img src={CHART} alt="" {...wholePicture("chart.png")} />
      </div>
    </main>,
  );
  copyPictureHere(document);
  const press = (id: string) => {
    place.querySelector(`#${id}`)?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    const key = new KeyboardEvent("keydown", {
      key: "c",
      code: "KeyC",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(key);
    return key.defaultPrevented;
  };
  expect(press("conversation")).toBe(false);
  expect(press("file")).toBe(true);
  await until(
    "the picture",
    () => copied.length,
    (count) => count === 1,
  );
  document.getSelection()?.selectAllChildren(place.querySelector("p") ?? place);
  expect(press("file")).toBe(false);
});
