import { agent, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import { offerOf } from "@loft/client/commands/offers";
import { Rejected } from "@loft/domain/error";
import { PluginId } from "@loft/domain/Plugin";
import { projectOf } from "@loft/domain/testing/threads";
import { ZoneId } from "@loft/domain/Zone";
import { TitleRpcs } from "@loft/plugin-titles/TitleRpcs";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// "Regenerate title", as a person finds it and hears what came of it.

const NAMED = "cellar";
const NAMES = ["tides", "harbour", "charts", NAMED];
const TITLES = { ...coding, id: PluginId.make("titles"), name: "Automatic titles" };
let app: Awaited<ReturnType<typeof openApp>>;
let found: () => string = () => "High water";
const asked = (what: "regenerate" | "retitle") =>
  app.server.heard().flatMap(({ tag, payload }) => (tag === `titles/${what}` ? [payload] : []));

beforeAll(async () => {
  app = await openApp(NAMES, (server) => {
    // Called as their threads are, but for one that somebody has named.
    server.answer("projects.list", () =>
      NAMES.map((name) =>
        projectOf(`project of ${name}`, {
          name,
          isNamed: name === NAMED,
          zoneId: ZoneId.make("personal"),
          touchedAt: Date.now(),
        }),
      ),
    );
    server.answer("plugins.watch", () => [[TITLES]]);
    server.answerFor("titles", TitleRpcs, {
      regenerate: ({ threadId }) => ({ was: threadId, is: found() }),
      retitle: () => undefined,
    });
  });
  for (const name of NAMES) {
    app.say(name, "idle", [user("When is it high?"), agent("At noon.")]);
  }
  await app.open("tides");
  await app.until("what the plugin can do", () => offerOf("titles/regenerate", false) !== undefined);
}, 60_000);

const row = (name: string) => app.besides(`Settle ${name}`)?.closest(".group\\/row")?.querySelector("a");
const entries = () =>
  [...document.querySelectorAll("[role=menu][data-open] [role=menuitem]")].map(({ textContent }) => textContent);
const openMenu = async (name: string) => {
  await app.until("no menu", () => entries().length === 0);
  flushSync(() => {
    row(name)?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
  });
  await app.until(`the menu of ${name}`, () => entries().some((entry) => entry.startsWith("Rename")));
};
const shown = (text: string) => app.until(`“${text}”`, () => document.body.textContent.includes(text));

it("is below Rename, says the new title, and takes it back", async () => {
  await openMenu(NAMED);
  // There it is with what is done to the thread.
  expect(entries()).toContain("Thread");
  expect(entries()).not.toContain("Regenerate title");
  app.key("Escape", { on: document.querySelector("[role=menu]") });
  await openMenu("harbour");
  expect(entries()[entries().findIndex((entry) => entry.startsWith("Rename")) + 1]).toBe("Regenerate title");
  await app.press("Regenerate title");
  await shown("Renamed to “High water”");
  expect(asked("regenerate")).toEqual([{ threadId: "harbour" }]);
  const undo = [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Undo");
  undo?.click();
  await app.until("the old one", () => asked("retitle").length === 1);
  expect(asked("retitle")).toEqual([{ threadId: "harbour", was: "High water", is: "harbour" }]);
});

it("is on a project of several threads too, for the one that it is called as", async () => {
  app.fork("harbour");
  await app.until("both threads", () => app.besides("Fork of harbour") !== undefined);
  await openMenu("harbour");
  await app.press("Regenerate title");
  await app.until("the question", () => asked("regenerate").length === 2);
  expect(asked("regenerate").at(-1)).toEqual({ threadId: "harbour" });
});

it("is a command for the thread that is open", async () => {
  found = () => "Low water";
  offerOf("titles/regenerate", false)?.run();
  await shown("Renamed to “Low water”");
  expect(asked("regenerate").at(-1)).toEqual({ threadId: "tides" });
});

it("says why there is no other one", async () => {
  found = () => {
    throw new Refused(new Rejected({ reason: "Unavailable", detail: "No small model is available" }));
  };
  await openMenu("harbour");
  await app.press("Regenerate title");
  await shown("Couldn't regenerate the title");
  await shown("No small model is available");
  expect(row("harbour")?.querySelector("[aria-busy]")).toBeNull();
});

it("has the row say that it goes on, and is not there while the plugin is off", async () => {
  app.server.withhold("titles/regenerate");
  await openMenu("charts");
  await app.press("Regenerate title");
  await app.until("the row", () => row("charts")?.querySelector("[aria-busy=true]")?.textContent === "charts");
  expect(row("harbour")?.querySelector("[aria-busy]")).toBeNull();

  app.server.tell("plugins.watch", [[{ ...TITLES, state: { _tag: "Off" } }]]);
  await app.until("no such command", () => offerOf("titles/regenerate", false) === undefined);
  await openMenu("harbour");
  expect(entries()).not.toContain("Regenerate title");
});
