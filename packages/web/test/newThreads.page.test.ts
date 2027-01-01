import { oneHere, openApp } from "./app.ts";

import { Rejected } from "@loft/domain/error";
import { expect, it } from "vite-plus/test";

import { Refused } from "./standInServer.ts";

const app = await openApp(["Tidewatch"]);
const draftIn = () => new URLSearchParams(window.location.search).get("draft");
const pressBeside = async (name: string) => {
  await app.until(`${name} in the sidebar`, () => app.besides(name) !== undefined);
  app.besides(name)?.click();
};

it("has a row for each thread that was begun, and goes back to what was written in it", async () => {
  await app.open("Tidewatch");
  await app.pressNew();
  await app.write("Compare three sonar libraries");
  const first = draftIn();
  // At once, as whoever has a second thought: it is another one all the same.
  await app.pressNew();
  await app.until("another one, with nothing in it", () => draftIn() !== first && app.written() === "");
  await app.write("Order the buoys");
  await pressBeside("Compare three sonar librariesDraft");
  await app.until("what was written there", () => app.written() === "Compare three sonar libraries");
  expect(draftIn()).toBe(first);
});

it("takes one away, and gives it back", async () => {
  const text = "Mind the anchor";
  const values = () => app.server.asked("drafts.save").flatMap((saved) => saved.values);
  await app.open("Tidewatch");
  await app.pressNew();
  await app.write(text);
  await app.until("it to be saved", () => values().some(({ value }) => value?.includes(text)));
  const id = values().find(({ value }) => value?.includes(text))?.id;
  /** What the server was told last of this one, and not of any other. */
  const saved = () => values().findLast((one) => one.id === id && !one.isOthers);
  await app.open("Tidewatch");

  const remove = `Remove the draft: ${text}`;
  await pressBeside(remove);
  await app.until("no row of it", () => app.besides(remove) === undefined);
  await app.until("that it is gone at the server", () => saved()?.value === null);
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Undo")?.click();
  await app.until("its row", () => app.besides(remove) !== undefined);
  await app.until("that it is saved again", () => saved()?.value?.includes(text) === true);
  expect(saved()).toMatchObject({ isOthers: false, kind: "thread" });
});

/** The model's button, which says the level too. */
const modelOf = () => oneHere('main [aria-label^="Model: "]');
const levelLine = () => document.querySelector<HTMLElement>('[aria-label="Permissions: Standard"]');
const isOn = (level: string) => modelOf()?.getAttribute("aria-label")?.endsWith(`, permission level ${level}`) === true;
const askOf = () =>
  [...document.querySelectorAll("[role=menuitemradio]")].find(({ textContent }) => textContent.startsWith("Ask"));
it("starts on the level that was chosen before the first message, which its draft keeps", async () => {
  await app.open("Tidewatch");
  await app.pressNew();
  await app.until("the level that is usual", () => isOn("Standard"));
  modelOf()?.click();
  await app.until("the line of the level", () => levelLine() !== null);
  levelLine()?.click();
  await app.until("the levels", () => askOf() !== undefined);
  askOf()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await app.until("the level that was chosen", () => isOn("Ask first"));
  await app.write("Sound the horn");
  await app.open("Tidewatch");
  await pressBeside("Sound the hornDraft");
  await app.until("what was written there", () => app.written() === "Sound the horn");
  expect(isOn("Ask first")).toBe(true);
  app.send();
  await app.until("the server to be asked", () => app.server.asked("threads.start").length === 1);
  expect(app.server.asked("threads.start")[0]).toMatchObject({ level: "ask" });
});

/** The part of the page that the message field is in and that nobody can write in for now. */
const closedField = () => oneHere("main [contenteditable=true]")?.closest("[inert]") ?? null;

/** From a page without such a field: on another start page, what is written next could still go into that one. */
const beginAnew = async () => {
  await app.open("Tidewatch");
  await app.pressNew();
};

it("gives the message back to its field where the thread was not started", async () => {
  app.server.answer("threads.start", () => {
    throw new Refused(new Rejected({ reason: { _tag: "Unavailable" }, detail: "The model is gone" }));
  });
  await beginAnew();
  await app.write("Paint the hull");
  app.send();
  await app.sees("Couldn't start the thread");
  await app.until("the message in its field", () => app.written() === "Paint the hull");
  expect(closedField()).toBeNull();
});

it("tells whoever has gone elsewhere that the message was not sent, and has it in its draft", async () => {
  await beginAnew();
  await app.write("Caulk the deck");
  app.server.isAway = true;
  app.server.lose();
  app.send();
  await app.until("a field that is closed", () => closedField() !== null);
  const left = draftIn();
  await app.pressNew();
  await app.until("another start page", () => draftIn() !== left && closedField() === null);
  app.server.isAway = false;
  await app.until("why", () => /Couldn't send your message.*The model is gone/.test(document.body.textContent));
  await pressBeside("Caulk the deckDraft");
  await app.until("the message in its field", () => app.written() === "Caulk the deck");
  expect(closedField()).toBeNull();
});

it("lets nobody write into the field while the thread is started, as that would be lost", async () => {
  app.server.withhold("threads.start");
  await beginAnew();
  await app.write("Paint the mast");
  expect(closedField()).toBeNull();
  app.send();
  await app.until("a field that is closed", () => closedField() !== null);
});
