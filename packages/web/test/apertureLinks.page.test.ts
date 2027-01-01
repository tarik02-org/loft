import { CallId } from "@loft/domain/CallId";
import { PIXEL } from "@loft/domain/testing/pixel";
import { agent, calls, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { ApertureRpcs } from "@loft/plugin-aperture/ApertureRpcs";
import { ApertureProblem, BrowserId, ServerId } from "@loft/plugin-aperture/Browser";
import type { Browser } from "@loft/plugin-aperture/Browser";
import { flushSync } from "react-dom";
import { beforeAll, expect, it, vi } from "vite-plus/test";

// A link to a session of Aperture opens here, whoever has made that.

const AT = "https://aperture.example.com";
const server = {
  id: ServerId.make("home"),
  name: "aperture/home",
  address: AT,
  credential: CredentialRef.make("loft/aperture"),
  account: "mira",
  place: null,
};
const browser = (sessionId: string): Browser => ({
  id: BrowserId.make(`browser-${sessionId}`),
  serverId: server.id,
  projectId: ProjectId.make("project of tides"),
  sessionId,
  label: `The ${sessionId}`,
  isMade: false,
  goes: false,
});

let browsers: ReadonlyArray<Browser> = [browser("known")];
let attached: ReadonlyArray<unknown> = [];
let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "shore", "script"], (loft) => {
    loft.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("aperture"), name: "Aperture" }]]);
    loft.answerFor("aperture", ApertureRpcs, {
      shoot: ({ id, tab, width }) => {
        if (id !== "browser-known" || (tab !== 4 && tab !== 3) || width !== 320) {
          throw new Refused(new ApertureProblem({ reason: { _tag: "Missing" }, detail: "no tab" }));
        }
        return { image: PIXEL, title: "Low water", url: "https://tides.example/low" };
      },
      servers: () => [server],
      statuses: () => [],
      unable: () => [],
      browsers: () => browsers,
      tabs: () =>
        browsers.flatMap(({ id }) => [
          { id, tab: 3, title: "Tide tables", url: "https://tides.example/", isOpen: true },
          { id, tab: 4, title: "Low water", url: "https://tides.example/low", isOpen: true },
        ]),
      attach: (wanted) => {
        attached = [...attached, wanted];
        if (wanted.sessionId === "gone") {
          throw new Refused(new ApertureProblem({ reason: { _tag: "Missing" }, detail: "session not found" }));
        }
        const made = browser(wanted.sessionId);
        browsers = [...browsers, made];
        return made;
      },
      lastTab: ({ id }) => ({ id, tab: 3 }),
    });
  });
  app.say("tides", "idle", [
    user("Where are they?"),
    agent(
      [
        `[this session](${AT}/-/sessions/fresh)`,
        `[that tab](${AT}/n/node/sessions/known/?tab=3)`,
        `[an old one](${AT}/-/sessions/gone)`,
        `[all of them](${AT}/-/sessions)`,
        "[another](https://elsewhere.example.com/-/sessions/fresh)",
      ].join("\n\n"),
    ),
  ]);
  await app.open("tides");
  await app.until("the links", () => link("this session")?.hasAttribute("data-opens-here") === true);
});

const link = (words: string) =>
  [...document.querySelectorAll<HTMLAnchorElement>("main a")].find(({ textContent }) => textContent === words);
/** Presses it, and answers whether that is left to the browser. */
const press = (words: string, keys: MouseEventInit = {}) => {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...keys });
  let isLeft = false;
  const look = (seen: Event) => {
    isLeft = !seen.defaultPrevented;
    // Else the page of the tests would leave for it.
    seen.preventDefault();
  };
  window.addEventListener("click", look, { once: true });
  flushSync(() => {
    link(words)?.dispatchEvent(event);
  });
  window.removeEventListener("click", look);
  return isLeft;
};

it("opens one that Loft did not have in a tab, for this project", async () => {
  expect(press("this session", { ctrlKey: true })).toBe(true);
  expect(attached).toEqual([]);
  expect(press("this session")).toBe(false);
  await app.until("the tab of it", () => app.tabs().some((words) => words.includes("Tide tables")));
  // A tab that comes to the front may ask once more, which is the same to the server.
  expect(new Set(attached.map((one) => JSON.stringify(one)))).toEqual(
    new Set([JSON.stringify({ projectId: "project of tides", serverId: "home", sessionId: "fresh", goes: false })]),
  );
});

it("opens the tab that is said of one that the project has, and attaches nothing", async () => {
  const [before, tabs] = [attached.length, app.tabs().length];
  expect(press("that tab")).toBe(false);
  await app.until("one tab more", () => app.tabs().length === tabs + 1);
  await app.until("its page", () => app.tabs().filter((words) => words.includes("Tide tables")).length === 2);
  expect(attached).toHaveLength(before);
});

it("says of one that is gone that it is, and has the way outside", async () => {
  press("an old one");
  await app.until("the word", () => document.body.textContent.includes("This browser no longer exists in Aperture."));
  expect(link("Open in browser")?.href).toBe(`${AT}/-/sessions/gone`);
});

it("leaves other pages of Aperture, and Apertures that are not connected, to the browser", () => {
  expect(press("all of them")).toBe(true);
  expect(press("another")).toBe(true);
});

const row = () => document.querySelector('[aria-label="Worked in a browser"]');

const preview = async (line: Element | null | undefined, broken = false) => {
  const image = Promise.withResolvers<void>();
  using decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockReturnValue(image.promise);
  line?.dispatchEvent(new PointerEvent("pointerover", { pointerType: "mouse", bubbles: true }));
  await app.until("the thumbnail to start loading on entry", () => decode.mock.calls.length > 0);
  for (const type of ["mouseover", "mouseenter", "mousemove"]) {
    line?.dispatchEvent(new MouseEvent(type, { bubbles: true }));
  }
  await app.until("the hover delay", () => line?.closest("[data-popup-open]") !== null);
  expect(document.querySelector("[data-slot=tooltip-viewport]")).toBeNull();
  if (broken) {
    image.reject(new Error("Broken image"));
    return;
  }
  image.resolve();
  await app.until("the preview", () => document.querySelector("[data-slot=tooltip-viewport] img") !== null);
};

it("previews and opens the page without unfolding the browser call", async () => {
  const name = "aperture__execute";
  const callId = CallId.make("read");
  const callLink = { plugin: PluginId.make("aperture"), kind: "browser", id: "browser-known/4" };
  app.say("shore", "running", [user("Check the tides"), calls(callId, name, { code: "return page.title()" })]);
  await app.open("shore");
  await app.sees("Working in a browser");
  const tool = { name, callId, callLink: { ...callLink, id: "browser-known/3" }, output: "", calls: [] };
  app.server.tell(
    "threads.events",
    [{ _tag: "Live", live: { partial: null, tools: [tool] } }],
    ({ threadId }) => threadId === "shore",
  );
  const selector = '[aria-label="Open browser tab"]';
  await app.until("the action on the folded live row", () => document.querySelector(selector) !== null);
  const live = app.buttonsSaying("Working in a browser").at(-1);
  await preview(live);
  expect(document.querySelector("[data-slot=tooltip-viewport]")?.textContent).toBe("");
  expect(live?.getAttribute("aria-expanded")).toBe("false");
  app.server.tell(
    "threads.events",
    [{ _tag: "Live", live: { partial: null, tools: [] } }],
    ({ threadId }) => threadId === "shore",
  );
  await app.until(
    "the preview to close with the live link",
    () => document.querySelector("[data-slot=tooltip-viewport]") === null,
  );
  app.say("shore", "idle", [{ _tag: "ToolResult", callId, name, text: "Tide tables", isError: false, callLink }]);
  await app.sees("1 step");
  flushSync(() => app.buttonsSaying("1 step").at(-1)?.click());
  await app.until("the browser row", () => row() !== null);
  const button = document.querySelector<HTMLButtonElement>(selector);
  expect(button).not.toBeNull();
  expect(row()?.getAttribute("aria-expanded")).toBe("false");
  await preview(row(), true);
  await app.until(
    "only the hint",
    () => document.querySelector("[data-slot=tooltip-viewport]")?.textContent === "Open browser tab",
  );
  button?.click();
  await app.until("the tab", () => app.tabs().some((words) => words.includes("Low water")));
  expect(row()?.getAttribute("aria-expanded")).toBe("false");
});

it("shows browser scripts with the tab, destination and separate output", async () => {
  const name = "aperture__execute";
  app.say("script", "idle", [
    user("Check high water"),
    calls("shot", name, {
      code: "// Check high water\nreturn page.screenshot()",
      tab: 4,
      browser: "browser-known",
      to: { at: "workspace", path: "high.png" },
    }),
    {
      _tag: "ToolResult",
      callId: CallId.make("shot"),
      name,
      text: "tab: 4\nThe pictures are in high.png",
      isError: false,
    },
  ]);
  await app.open("script");
  flushSync(() => app.buttonsSaying("1 step").at(-1)?.click());
  await app.press("Worked in a browser: Check high water");
  await app.sees("return page.screenshot()");
  expect(document.querySelector('[aria-label="Output"]')?.textContent).toBe("tab: 4\nThe pictures are in high.png");
  expect(document.body.textContent).toContain("Tab 4");
  expect(document.body.textContent).toContain("browser-known");
  expect(document.body.textContent).toContain("workspace:high.png");
});
