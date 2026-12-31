import { allHere, openApp } from "./app.ts";
import { agent, user } from "./conversations.ts";
import { PHONE, sizePage } from "./page.ts";
import { coding } from "./runningPlugin.ts";

import { PluginId } from "@loft/domain/Plugin";
import { SuggestionRpcs } from "@loft/plugin-suggestions/SuggestionRpcs";
import { beforeAll, expect, it } from "vite-plus/test";

// What a person would write next, in grey in the empty message field.

let app: Awaited<ReturnType<typeof openApp>>;
/** What the server's half says now. */
let next: string | null = "run the tests of the parser";
beforeAll(async () => {
  app = await openApp(["tides", "lights"], (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("suggestions"), name: "Suggestions" }]]);
    server.answerFor("suggestions", SuggestionRpcs, { next: () => next });
  });
  // Before the first answer there is nothing to go by.
  for (const name of ["tides", "lights"]) {
    app.say(name, "idle", [user("Make the parser read dates"), agent("It does now.")]);
  }
  await app.open("tides");
});

/** The threads that were asked about, one after another. */
const asked = () => app.server.heard().flatMap(({ tag, payload }) => (tag === "suggestions/next" ? [payload] : []));
/** That of the thread in front. */
const field = () => {
  const front = allHere("main .dv-render-overlay").find(({ style }) => style.visibility !== "hidden");
  return (front ?? document).querySelector<HTMLElement>("[aria-label=Message]");
};
const grey = () => field()?.querySelector<HTMLElement>(".is-editor-empty")?.dataset["placeholder"];
const heard = () => document.getElementById(field()?.getAttribute("aria-describedby") ?? "")?.textContent;

it("shows it in the place of the usual words, and says so to who cannot see it", async () => {
  await app.until("the suggestion", () => grey() === "run the tests of the parser");
  expect(heard()).toBe("Suggested: run the tests of the parser. Tab takes it.");
  expect(app.written()).toBe("");
  expect(asked()).toEqual([{ threadId: "tides" }]);
});

it("is gone while something is written, and is written by Tab, which never sends", async () => {
  await app.write("no");
  await app.until("no suggestion", () => heard() === "");
  // It moves the focus then, as everywhere.
  expect(app.key("Tab", { on: field() })).toBe(false);
  app.key("a", { on: field(), ctrlKey: true });
  app.key("Backspace", { on: field() });
  await app.until("the suggestion again", () => grey() === "run the tests of the parser");
  expect(app.key("Tab", { on: field() })).toBe(true);
  await app.until("it in the field", () => app.written() === "run the tests of the parser");
  expect(app.server.asked("threads.send")).toHaveLength(0);
});

it("does not come up again once it is sent, and the next one is asked for at the next end", async () => {
  next = "try it with a leap year";
  app.send();
  await app.until("an empty field", () => app.written() === "");
  expect(grey()).not.toBe("run the tests of the parser");
  app.say("tides", "idle", [agent("They pass.")]);
  await app.until("the next one", () => grey() === "try it with a leap year");
  expect(asked()).toEqual([{ threadId: "tides" }, { threadId: "tides" }]);
});

it("leaves the usual words where nobody knows one", async () => {
  next = null;
  await app.open("lights");
  await app.until("the question", () => asked().length === 3);
  expect(grey()).toBe("Reply");
  expect(app.key("Tab", { on: field() })).toBe(false);
});

it("is taken with a button on a phone, which writes what is shown", async () => {
  sizePage(PHONE);
  await app.open("tides");
  // Of the last end, as nothing was said since.
  await app.until("the one of before", () => grey() === "try it with a leap year");
  next = "read the table of tides";
  app.say("tides", "idle", [user("And the lights?"), agent("Done.")]);
  await app.until("the new one", () => grey() === "read the table of tides");
  await app.touch("Use the suggestion");
  await app.until("it in the field", () => app.written() !== "");
  expect(app.written()).toBe("read the table of tides");
});
