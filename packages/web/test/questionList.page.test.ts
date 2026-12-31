import { allHere, calls, oneHere, openApp, user } from "./app.ts";

import type { Ask } from "@loft/domain/Request";
import { USUAL } from "@loft/domain/Theme";
import type { Chosen, QuestionLayout } from "@loft/domain/Theme";
import { flushSync } from "react-dom";
import { beforeEach, expect, it } from "vite-plus/test";

// Several questions of an agent, all below each other in one card.

let chosen: Chosen = USUAL;
let revision = 1;
const app = await openApp(["sent", "led", "numbers", "kept", "agent's word", "alone", "undecided"], (server) => {
  server.answer("themes.appearance", () => ({ revision, themes: [], chosen }));
});
/** What the person has chosen in the settings. */
const usually = (questions: QuestionLayout) => {
  chosen = { ...USUAL, questions };
  revision += 1;
  app.server.tell("changes.watch", [["themes"]]);
};
beforeEach(() => {
  usually("list");
});

const QUAY = {
  name: "Quay",
  question: "Is the quay open?",
  choices: [{ label: "Yes" }, { label: "No" }],
  several: false,
};
const CARGO = {
  name: "Cargo",
  question: "What is on board?",
  choices: [{ label: "Salt" }, { label: "Rope" }, { label: "Lamps" }],
  several: true,
};
const CAPTAIN = { name: "Captain", question: "Who is the captain?", choices: [], several: false };
const ALL: Ask = { _tag: "Questions", isAwaited: true, questions: [QUAY, CARGO, CAPTAIN] };

const answersTo = (name: string) =>
  app.server
    .asked("requests.answer")
    .filter(({ requestId }) => requestId.startsWith(`${name} `))
    .map(({ answer }) => answer);
async function asks(name: string, ask: Ask = ALL) {
  app.say(name, "running", [user("Go on"), calls("call", "ask", {})]);
  app.ask(name, "call", ask);
  await app.open(name);
}
/** One of the questions in the card. */
const part = (question: string) =>
  allHere("main form [role=group]").find((group) => group.querySelector("h4")?.textContent === question);
const isAt = (question: string) => part(question)?.contains(document.activeElement) === true;
const focus = (question: string) => {
  flushSync(() => {
    part(question)?.querySelector<HTMLElement>("button")?.focus();
  });
};
const checked = () => allHere("main form [aria-checked=true]").map((one) => one.textContent);

it("has all questions below each other, and sends their answers together", async () => {
  await asks("sent");
  for (const { question } of [QUAY, CARGO, CAPTAIN]) {
    await app.sees(question);
  }
  expect(oneHere("main form [role=tablist]")).toBeNull();
  await app.press("No");
  // It is one of several questions, so nothing is sent by that.
  expect(answersTo("sent")).toEqual([]);
  await app.press("Lamps");
  await app.press("Salt");
  await app.fill(CAPTAIN.question, "Mira");
  await app.press("Send");
  await app.until("the answer", () => answersTo("sent").length === 1);
  expect(answersTo("sent")).toEqual([
    { _tag: "Said", said: [{ chosen: ["No"] }, { chosen: ["Salt", "Lamps"] }, { chosen: [], words: "Mira" }] },
  ]);
});

it("leads to the first question without an answer as one sends, and says which those are", async () => {
  await asks("led");
  // Also from the message, which has the focus in a thread that was just opened.
  await app.until("the focus in the message", () => document.activeElement?.getAttribute("aria-label") === "Message");
  await app.press("Yes");
  expect(app.count("Not answered")).toBe(0);
  await app.press("Send");
  await app.until("the second question", () => isAt(CARGO.question));
  expect(app.count("Not answered")).toBe(2);
  expect(answersTo("led")).toEqual([]);
  await app.press("Rope");
  expect(app.count("Not answered")).toBe(1);
  await app.press("Send");
  // One is answered in words alone, so one writes at once.
  await app.until(
    "the field of the third",
    () => document.activeElement?.getAttribute("aria-label") === CAPTAIN.question,
  );
});

it("counts numbers for the question that has the focus, and goes on where one choice is all", async () => {
  await asks("numbers");
  await app.sees(CAPTAIN.question);
  app.leaveField();
  focus(CARGO.question);
  expect([app.key("3"), app.key("1")]).toEqual([true, true]);
  expect(checked()).toEqual(["Salt", "Lamps"]);
  focus(QUAY.question);
  expect(app.key("2")).toBe(true);
  await app.until("the next one that is open", () => isAt(CAPTAIN.question));
  expect(checked()).toEqual(["No", "Salt", "Lamps"]);
  expect(answersTo("numbers")).toEqual([]);
});

it("keeps what was chosen and written as the layout changes", async () => {
  usually("tabs");
  await asks("kept");
  await app.until("one at a time", () => oneHere("main form [role=tablist]") !== null);
  await app.press("No");
  await app.press("Captain");
  await app.fill(CAPTAIN.question, "Mi");
  usually("list");
  await app.until("all of them", () => part(CARGO.question) !== undefined);
  expect(checked()).toEqual(["No"]);
  expect((await app.fill(CAPTAIN.question, "")).textContent).toBe("Mi");
  usually("tabs");
  await app.until("one at a time again", () => oneHere("main form [role=tablist]") !== null);
  await app.press("Quay");
  expect(checked()).toEqual(["No"]);
});

it("goes by the agent where that says how, and else by the person", async () => {
  usually("tabs");
  await asks("agent's word", { ...ALL, layout: "list" });
  await app.sees(QUAY.question);
  expect(part(CARGO.question)).toBeDefined();
});

it("has one question alone as it always is", async () => {
  await asks("alone", { ...ALL, questions: [QUAY] });
  await app.sees(QUAY.question);
  expect(part(QUAY.question)).toBeUndefined();
  await app.press("Yes");
  await app.until("the answer", () => answersTo("alone").length === 1);
  expect(answersTo("alone")).toEqual([{ _tag: "Said", said: [{ chosen: ["Yes"] }] }]);
});

it("leaves all of them to the agent, and declines all of them", async () => {
  await asks("undecided");
  await app.press("Yes");
  await app.press("You decide");
  await app.until("the answer", () => answersTo("undecided").length === 1);
  expect(answersTo("undecided")).toEqual([{ _tag: "YouDecide" }]);
});
