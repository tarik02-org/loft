import { expect, it } from "vite-plus/test";

import { AttachmentId } from "./Attachment.ts";
import { EnvironmentId } from "./EnvironmentId.ts";
import { leftWords, problemWithAnswer, problemWithValue } from "./Request.ts";
import type { Ask, FormField, Said } from "./Request.ts";

type Type = FormField["type"];
const fits = (type: Type, ...values: ReadonlyArray<Parameters<typeof problemWithValue>[1]>) =>
  values.map((value) => problemWithValue({ name: "f", label: "F", required: true, type }, value) === undefined);
const text = (format: NonNullable<Extract<Type, { readonly _tag: "Text" }>["format"]>): Type => ({
  _tag: "Text",
  format,
});
const options = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
];

it("takes only values of a field's type", () => {
  expect(fits({ _tag: "Text" }, "x", 1, true, null, ["x"])).toEqual([true, false, false, false, false]);
  expect(fits({ _tag: "Number", integer: false }, 1.5, -2, "1")).toEqual([true, true, false]);
  expect(fits({ _tag: "Number", integer: true }, 1.5, -2)).toEqual([false, true]);
  expect(fits({ _tag: "Boolean" }, false, "false")).toEqual([true, false]);
  expect(fits({ _tag: "Choice", options, several: false }, "a", "A", ["a"])).toEqual([true, false, false]);
  expect(fits({ _tag: "Choice", options, several: true }, ["a", "b"], ["a", "c"], "a")).toEqual([true, false, false]);
});

it("holds text to its format", () => {
  expect(fits(text("email"), "me@example.com", "me", "me @example.com")).toEqual([true, false, false]);
  expect(fits(text("uri"), "https://example.com/a", "example.com")).toEqual([true, false]);
  expect(fits(text("date"), "2028-02-29", "2026-02-29", "24.12.2026")).toEqual([true, false, false]);
  expect(
    fits(text("date-time"), "2026-12-24T10:30:00Z", "2026-12-24T10:30:00+02:00", "2026-12-24T10:30", "2026-12-24"),
  ).toEqual([true, true, false, false]);
});

const field = (required: boolean): FormField => ({ name: "f", label: "F", required, type: { _tag: "Text" } });

it("needs only what is required", () => {
  expect([undefined, ""].map((value) => problemWithValue(field(false), value))).toEqual([undefined, undefined]);
  expect([undefined, ""].map((value) => problemWithValue(field(true), value) === undefined)).toEqual([false, false]);
});

it("takes the kind of answer that was asked for, or a no", () => {
  const asks: ReadonlyArray<Ask> = [
    { _tag: "Approval", action: { kind: "tool.call", target: "a", detail: "" } },
    { _tag: "Form", from: "a", message: "", fields: [] },
    { _tag: "Visit", from: "a", message: "", url: "https://a.example" },
    {
      _tag: "Install",
      of: { _tag: "Build", isApp: false, version: "1", branch: null, commit: "c0ffee1", migrations: [] },
      what: "",
      asked: { by: [], lines: [], steps: [] },
    },
  ];
  const taken = asks.map((ask) =>
    ([{ _tag: "Approved" }, { _tag: "Filled", values: {} }, { _tag: "Visited" }, { _tag: "Declined" }] as const).map(
      (answer) => problemWithAnswer(ask, answer) === undefined,
    ),
  );
  expect(taken).toEqual([
    [true, false, false, true],
    [false, true, false, true],
    [false, false, true, true],
    [true, false, false, true],
  ]);
});

it("takes an answer to each question, or files alone", () => {
  const ask: Ask = {
    _tag: "Questions",
    isAwaited: true,
    questions: [
      { name: "Database", question: "Which?", choices: [{ label: "A" }, { label: "B" }], several: false },
      { name: "Notes", question: "What else?", choices: [], several: false },
    ],
  };
  const file = { id: AttachmentId.make("f"), name: "a.png", mimeType: "image/png", size: 1 };
  const problem = (...said: ReadonlyArray<Said>) => problemWithAnswer(ask, { _tag: "Said", said });
  expect(problem({ chosen: ["A"] }, { chosen: [], words: "no" })).toBeUndefined();
  expect(problem({ chosen: [], words: "C" }, { chosen: [], words: "no" })).toBeUndefined();
  expect(problem({ chosen: ["A"] }, { chosen: [], words: " " })).toContain("Notes");
  expect(problem({ chosen: ["C"] }, { chosen: [], words: "no" })).toContain("Database");
  expect(problem({ chosen: ["A", "B"] }, { chosen: [], words: "no" })).toContain("Database");
  expect(problem({ chosen: ["A"] })).toBeDefined();
  const nothing = [{ chosen: [] }, { chosen: [] }];
  expect(problemWithAnswer(ask, { _tag: "Said", said: nothing, attachments: [file] })).toBeUndefined();
  expect(problemWithAnswer(ask, { _tag: "YouDecide" })).toBeUndefined();
  expect(problemWithAnswer(ask, { _tag: "Approved" })).toBeDefined();
});

const approved = (...folders: ReadonlyArray<string>) => ({ _tag: "Approved", folders }) as const;

it("takes as many folders as an agent asked to begin in", () => {
  const ask: Ask = {
    _tag: "Approval",
    action: { kind: "environment.attach", target: "nimbus", detail: "" },
    folders: { environmentId: EnvironmentId.make("nimbus"), folders: [{ path: "~/tides" }] },
  };
  const { folders: _none, ...without } = ask;
  expect(problemWithAnswer(ask, { _tag: "Approved" })).toBeUndefined();
  expect(problemWithAnswer(ask, approved("~/harbour"))).toBeUndefined();
  expect(problemWithAnswer(ask, approved("~/harbour", "~/tides"))).toBeDefined();
  expect(problemWithAnswer(without, approved("~/harbour"))).toBeDefined();
});

it("takes another text only for what is sent as the person, and none that says nothing", () => {
  const letter = { service: "Slack", to: "#tide-worker", within: "Harbour", as: "mira" };
  const action = { kind: "tool.call", target: "slack/send", detail: "After six" } as const;
  const ask: Ask = { _tag: "Approval", action, letter };
  expect(problemWithAnswer(ask, { _tag: "Approved" })).toBeUndefined();
  expect(problemWithAnswer(ask, { _tag: "Approved", letter: "At seven" })).toBeUndefined();
  expect(problemWithAnswer(ask, { _tag: "Approved", letter: " \n" })).toBeDefined();
  expect(problemWithAnswer({ _tag: "Approval", action }, { _tag: "Approved", letter: "At seven" })).toBeDefined();
});

const asking = (isAnother: boolean): Ask => ({
  _tag: "Approval",
  action: { kind: "tool.call", target: "pulls/merge", detail: "#12" },
  asked: { by: [], lines: [], steps: [], ...(isAnother ? { isAnother } : {}) },
});

it("says that an agent has gone on, or had done so before, only for as long as that can be answered", () => {
  const open = { ask: asking(false), answer: null };
  expect(leftWords(open)).toEqual([]);
  expect(leftWords({ ...open, leftAt: 1 })).toEqual([expect.stringContaining("continued without an answer")]);
  expect(leftWords({ ask: asking(true), answer: null })).toEqual([expect.stringContaining("no answer yet")]);
  expect(leftWords({ ask: asking(true), answer: { _tag: "Approved" }, leftAt: 1 })).toEqual([]);
});
