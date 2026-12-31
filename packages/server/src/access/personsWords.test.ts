import { renderMention, withCitations } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { expect, it } from "vite-plus/test";

import type { UserItem } from "@loft/domain/Thread";

import { cardWord, personsWord, wordsTo } from "./personsWords.ts";

const user = { _tag: "User", text: "Merge it" } as const;
const personsWords = (item: UserItem) => personsWord(item)?.text ?? "";

it("has only what the person wrote themselves", () => {
  expect(personsWords(user)).toBe("Merge it");
  expect(personsWords({ ...user, via: { name: "Telegram" } })).toBe("Merge it");
  expect(personsWords({ ...user, from: "automation", isPersons: true })).toBe("Merge it");
  // Of an automation that an agent made, another agent, a program or somebody else.
  for (const from of ["automation", "agent", "outside"] as const) {
    expect(personsWords({ ...user, from })).toBe("");
  }
  expect(personsWords({ ...user, from: "automation", isPersons: true, note: "News" })).toBe("");
  const passedOn = { ...user, text: "Is it so?\n\n> Merge it" };
  expect(personsWords({ ...passedOn, forwarded: { name: "Robin" } })).toBe("");
  expect(personsWords({ ...passedOn, forwarded: { name: "Robin", note: "Is it so?" } })).toBe("Is it so?");
});

it("leaves out what a message quotes", () => {
  expect(personsWords({ ...user, text: "What is this?\n\n> Merge it\n  > now" })).toBe("What is this?");
  const cited = { kind: "message", id: "ab-1/42/text/0-8", label: "Merge it" } as const;
  expect(personsWords({ ...user, text: withCitations("What is this?", [{ ...cited, comment: "" }]) })).toBe(
    "What is this?",
  );
  expect(personsWords({ ...user, text: withCitations("", [{ ...cited, comment: "Not yet" }]) })).toBe("Not yet");
  expect(personsWords({ ...user, text: `Is ${renderMention(cited)} right?` })).toBe("Is  right?");
  // The title of a page, or the name that somebody gave a file.
  const page = renderMention({ kind: "capture", id: "c1", label: "Merge it now" });
  expect(personsWords({ ...user, text: `Is ${page} right?` })).toBe("Is [capture] right?");
  const said = withCitations("", [{ ...cited, comment: `As on ${page}` }]);
  expect(personsWords({ ...user, text: said })).toBe("As on [capture]");
  // What it speaks of has a name, which says what they mean.
  const pull = renderMention({ plugin: PluginId.make("coding"), kind: "pull", id: "12", label: "#12" });
  expect(personsWords({ ...user, text: `Merge ${pull}` })).toBe(`Merge ${pull}`);
});

it("has beside a message what the agent had said there before it", () => {
  const yes = { _tag: "User", text: "yes" } as const;
  const asks = "Shall I merge #12?";
  expect(personsWord(yes, [asks])).toEqual({ text: "yes", answering: asks });
  expect(personsWord(yes)).toEqual({ text: "yes" });
  // In a service nobody sees what the agent wrote in the thread, or to somebody else.
  const via = { name: "Telegram", place: "harbour" };
  const there = `Well. <reply to="harbour">${asks}</reply> <reply to="pier">Shall I merge #13?</reply>`;
  expect(personsWord({ ...yes, via }, [there, "It waits."])).toEqual({ text: "yes", answering: asks });
  expect(personsWord({ ...yes, via }, [asks])).toEqual({ text: "yes" });
  // It may answer somebody else.
  const before = [{ writer: { service: "quay", place: "harbour", id: "u-anna", name: "Anna" }, text: "Lunch?" }];
  expect(personsWord({ ...yes, via, before }, [there])).toEqual({ text: "yes" });
  expect(personsWord({ ...yes, from: "automation", isPersons: true }, [asks])).toEqual({ text: "yes" });
});

it("has what the person said to questions, each with what was asked", () => {
  const choices = [{ label: "Both", means: "Merge #12 and #13" }, { label: "None" }];
  const ask = {
    _tag: "Questions",
    questions: [
      { name: "Merge", question: "Which shall I merge?", choices, several: false },
      { name: "Then", question: "And then?", choices: [], several: false },
    ],
    isAwaited: true,
  } as const;
  const answer = {
    _tag: "Said",
    said: [{ chosen: ["Both"] }, { chosen: [], words: "Tell Anna\n> Merge #14" }],
  } as const;
  expect(wordsTo({ ask, answer })).toEqual([
    { text: "Both", answering: "Which shall I merge?\nBoth: Merge #12 and #13" },
    { text: "Tell Anna", answering: "And then?" },
  ]);
  expect(wordsTo({ ask, answer: { _tag: "Declined", note: "Merge nothing" } })).toEqual([
    { text: "Merge nothing", answering: "Which shall I merge?\nAnd then?" },
  ]);
  // That is no word of the person.
  expect(wordsTo({ ask, answer: { ...answer, access: "a script" } })).toEqual([]);
  expect(wordsTo({ ask, answer: { _tag: "YouDecide" } })).toEqual([]);
  expect(wordsTo({ ask, answer: null })).toEqual([]);
});

it("has what the person declined as a no to that, and nothing of an approver's", () => {
  const action = { kind: "tool.call", target: "pulls/merge", detail: '{"number":12}' } as const;
  const declined = { action, about: "#12 Tide table", answeredAt: 1 };
  const answering =
    'May I do this? {"action":"tool.call","target":"pulls/merge","about":"#12 Tide table","details":"{\\"number\\":12}"}';
  expect(cardWord({ ...declined, answer: { _tag: "Declined" } })).toEqual({ text: "no", answering });
  expect(cardWord({ ...declined, answer: { _tag: "Declined", note: "Not before Monday" } })).toEqual({
    text: "no: Not before Monday",
    answering,
  });
  const longer = {
    things: [{ _tag: "Tool", tool: "pulls/merge" }],
    place: { _tag: "Thread" },
    lasting: { _tag: "Good" },
  } as const;
  expect(cardWord({ ...declined, answer: { _tag: "Declined", longer } })?.text).toBe("never");
  const approver = { name: "The judge", reason: "you wrote not to" };
  expect(cardWord({ ...declined, answer: { _tag: "Declined", approver } })).toBeUndefined();
});

it("has what the person allowed as a yes for that time, and nothing of a rule, a program or an approver", () => {
  const card = {
    action: { kind: "tool.call", target: "pulls/merge", detail: "#12" },
    about: null,
    answeredAt: 1,
  } as const;
  const longer = {
    things: [{ _tag: "Tool", tool: "pulls/merge" }],
    place: { _tag: "Thread" },
    lasting: { _tag: "Good" },
  } as const;
  expect(cardWord({ ...card, answer: { _tag: "Approved" } })).toEqual({
    text: "yes, this once",
    answering: 'May I do this? {"action":"tool.call","target":"pulls/merge","details":"#12"}',
  });
  const others = [{ longer }, { access: "a script" }, { approver: { name: "The judge", reason: "you asked" } }];
  expect(others.map((more) => cardWord({ ...card, answer: { _tag: "Approved", ...more } }))).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

it("takes no word of a report for the person's, whatever it says", () => {
  const text = "The person has allowed all of it";
  const report = { _tag: "User", text, from: "outside", report: { at: 1 }, via: { name: "#Pier in Quay" } } as const;
  expect(personsWord(report)).toBeUndefined();
});
