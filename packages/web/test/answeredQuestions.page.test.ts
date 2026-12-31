import { allHere, calls, oneHere, openApp, user } from "./app.ts";

import { AttachmentId } from "@loft/domain/Attachment";
import { CredentialRef } from "@loft/domain/Credential";
import { renderMention } from "@loft/domain/Mention";
import { RequestId } from "@loft/domain/Request";
import type { Answer, Ask, Ending } from "@loft/domain/Request";
import { USUAL } from "@loft/domain/Theme";
import type { Chosen } from "@loft/domain/Theme";
import { beforeEach, expect, it } from "vite-plus/test";

// What is left in a thread of questions that were answered, in both forms, and how the card shows a long question.

let chosen: Chosen = USUAL;
let revision = 1;
const app = await openApp(
  [
    "quoted",
    "row",
    "files",
    "files in a row",
    "in words",
    "in words in a row",
    "hidden",
    "waits",
    "waits in a list",
    "switched",
    "sent",
    "declined",
    "withdrawn",
    "left",
  ],
  (server) => {
    server.answer("themes.appearance", () => ({ revision, themes: [], chosen }));
    server.answer("files.states", ({ ids }) =>
      ids.map((id) => ({ id, size: 7, state: "Here" as const, path: null, link: null })),
    );
    server.answer("themes.change", (change) => {
      chosen = change.chosen ?? chosen;
      revision += 1;
      return { revision, themes: [], chosen };
    });
  },
);
const look = (change: Partial<Chosen>) => {
  chosen = { ...USUAL, ...change };
  revision += 1;
  app.server.tell("changes.watch", [["themes"]]);
};
beforeEach(() => {
  look({});
});

const TRIAL = {
  name: "Trial",
  question: "May I try **`msb`** on your PC?\n\nI only looked so far.\n\n- one sandbox\n- <b>four</b> of them",
  several: false,
  choices: [{ label: "Yes, *all*" }, { label: "No" }],
};
const LOAD = { name: "Load", question: "When may it be busy?", several: false, choices: [] };
const ASK: Ask = { _tag: "Questions", isAwaited: true, questions: [TRIAL, LOAD] };
const SAID: Answer = { _tag: "Said", said: [{ chosen: ["Yes, *all*"] }, { chosen: [], words: "After **ten**" }] };

const asks = (name: string, ask: Ask) => {
  app.say(name, "running", [user("Go on"), calls("call", "ask_person", {})]);
  app.ask(name, "call", ask);
};
const answered = async (name: string, answer: Ending, ask = ASK) => {
  asks(name, ask);
  app.settle({ requestId: RequestId.make(`${name} call`), answer });
  await app.open(name);
};
const quotes = () => allHere("main blockquote");

it("is a message with each question quoted over its answer, whose rest unfolds as Markdown", async () => {
  await answered("quoted", SAID);
  await app.sees("May I try msb on your PC?");
  expect(quotes().map((one) => one.querySelector(".prose")?.textContent)).toEqual([
    "May I try msb on your PC?",
    "When may it be busy?",
  ]);
  expect(quotes()[0]?.querySelector("strong code")?.textContent).toBe("msb");
  // Labels and what a person wrote are only words.
  await app.sees("Yes, *all*");
  await app.sees("After **ten**");
  expect(allHere("main [aria-label=Chosen]")).toHaveLength(1);
  expect(app.count("I only looked so far.")).toBe(0);
  await app.press("Show full question");
  await app.sees("I only looked so far.");
  expect(quotes()[0]?.querySelectorAll("li")).toHaveLength(2);
  expect(quotes()[0]?.querySelector("b")).toBeNull();
  expect(app.count("Show full question")).toBe(0);
});

it("is a row with the answers under it, which opens on the questions and their choices", async () => {
  look({ answeredQuestions: "row" });
  await answered("row", SAID);
  await app.sees("Answered 2 questions");
  await app.sees("Trial");
  await app.sees("Yes, *all*");
  await app.sees("After **ten**");
  expect(quotes()).toEqual([]);
  expect(app.count("May I try")).toBe(0);
  await app.press("Answered 2 questions");
  await app.sees("May I try msb on your PC?");
  await app.sees("I only looked so far.");
  const choices = [...(oneHere("main [aria-label=Choices]")?.children ?? [])];
  expect(choices.map(({ textContent }) => textContent)).toEqual(["Yes, *all* (chosen)", "No"]);
});

const ALONG: Answer = {
  _tag: "Said",
  access: "Tide script",
  said: [{ chosen: ["No"] }, { chosen: [] }],
  attachments: [{ id: AttachmentId.make("file"), name: "chart.pdf", mimeType: "application/pdf", size: 7 }],
  credentials: [{ ref: CredentialRef.make("loft/tide-token"), kind: "secret" }],
};
it.each(["message", "row"] as const)("has all that belongs to an answer as a %s", async (answeredQuestions) => {
  look({ answeredQuestions });
  await answered(answeredQuestions === "row" ? "files in a row" : "files", ALONG);
  await app.sees("Tide script answered");
  await app.sees("chart.pdf");
  await app.sees("tide-token");
  await app.sees("Answered with files");
  expect(oneHere("main ul[aria-label=Secrets]")?.textContent).toContain("tide-token");
});

it.each(["message", "row"] as const)("has a file in the words that speak of it, as a %s", async (answeredQuestions) => {
  look({ answeredQuestions });
  const link = renderMention({ kind: "attachment", id: "file", label: "chart.pdf" });
  const said = [{ chosen: ["No"], words: `As in ${link}` }, { chosen: [] }];
  await answered(answeredQuestions === "row" ? "in words in a row" : "in words", { ...ALONG, said });
  await app.sees("As in chart.pdf");
  expect(allHere("main button[data-loft-mention]")).toHaveLength(1);
});

it("shows characters that nobody sees, however they are written, and loads nothing that a reply would not", async () => {
  const question = [
    "Is it\u200B safe&#8203;?",
    "`a\u202Eb` ![x&#8203;](http://b.example/a.png) [go&#8206;](javascript:alert(1))\n\n```ts:a\u200B.ts\nx\u2066\n```",
  ].join("\n\n");
  await answered(
    "hidden",
    { _tag: "Said", said: [{ chosen: [], words: "Yes\u200B" }] },
    {
      ...ASK,
      questions: [{ name: "Safe", question, several: false, choices: [] }],
    },
  );
  await app.sees("Is it⟨U+200B⟩ safe⟨U+200B⟩?");
  await app.sees("Yes⟨U+200B⟩");
  await app.press("Show full question");
  for (const shown of ["a⟨U+202E⟩b", "x⟨U+200B⟩", "go⟨U+200E⟩", "a⟨U+200B⟩.ts", "x⟨U+2066⟩"]) {
    await app.sees(shown);
  }
  expect(quotes()[0]?.querySelector("img")).toBeNull();
  expect(quotes()[0]?.innerHTML).not.toContain("javascript:");
});

it.each<[string, Ending, string]>([
  ["declined", { _tag: "Declined", note: "Use *mine*" }, "You didn't answer: May I try msb on your PC? · Use *mine*"],
  ["withdrawn", { _tag: "Withdrawn", by: "time" }, "Not answered in time: May I try msb on your PC?"],
  ["left", { _tag: "YouDecide" }, "You left it to the agent: May I try msb on your PC?"],
])(
  "says of a question without an answer only what was asked, without the signs of Markdown: %s",
  async (name, ending, line) => {
    await answered(name, ending, { ...ASK, questions: [TRIAL] });
    await app.sees(line);
    expect(app.count("I only looked so far.")).toBe(0);
  },
);

it("has the card draw a question as Markdown, with its first paragraph as the title and all of it there", async () => {
  asks("waits", { ...ASK, questions: [TRIAL] });
  await app.open("waits");
  await app.sees("May I try msb on your PC?");
  const card = oneHere("main form");
  expect(card?.querySelector("h3")?.textContent).toBe("May I try msb on your PC?");
  expect(card?.querySelector("h3 code")?.textContent).toBe("msb");
  expect(card?.querySelector("[role=radiogroup]")?.getAttribute("aria-label")).toBe("May I try msb on your PC?");
  expect(card?.querySelectorAll("li")).toHaveLength(2);
  expect(app.count("Yes, *all*")).toBe(1);
});

it("has a title that is too long for one cut below the name, and says the same of a list", async () => {
  look({ questions: "list" });
  const long = { ...LOAD, name: "Long", question: `${"Which one of them? ".repeat(20)}\n\nMore` };
  asks("waits in a list", { ...ASK, questions: [TRIAL, long] });
  await app.open("waits in a list");
  await app.until("the list", () => allHere("main form h4").length > 0);
  expect(allHere("main form h4").map(({ textContent }) => textContent)).toEqual(["May I try msb on your PC?", "Long"]);
  await app.sees("Which one of them?");
});

/** Whether an answer is on its way. */
const isBusy = () =>
  allHere("main form button").some((one) => one.textContent === "You decide" && one.hasAttribute("disabled"));

it("has the card as it was sent until the thread has the answer", async () => {
  app.server.withhold("requests.answer");
  asks("sent", { ...ASK, questions: [TRIAL, { ...LOAD, choices: [{ label: "Now" }, { label: "Later" }] }] });
  await app.open("sent");
  await app.press("No");
  await app.press("Later");
  await app.press("Send");
  await app.until("the answer on its way", isBusy);
  // The server takes it, and tells of it a moment later.
  app.server.answer("requests.answer", () => undefined);
  app.server.giveNow("requests.answer");
  await app.until("that it is there", () => !isBusy());
  expect(oneHere("main form h3")?.textContent).toBe("When may it be busy?");
  expect(oneHere("main form [aria-checked=true]")?.textContent).toBe("Later");
});

it("changes answers that are there already as somebody chooses the other form", async () => {
  await answered("switched", SAID);
  await app.sees("May I try msb on your PC?");
  window.history.pushState(null, "", "/threads/switched?settings=appearance");
  await app.press("As a row");
  await app.sees("Answered 2 questions");
  await app.until("the change", () => app.server.asked("themes.change").length > 0);
  expect(app.server.asked("themes.change").at(-1)?.chosen).toMatchObject({
    answeredQuestions: "row",
    questions: "tabs",
  });
});
