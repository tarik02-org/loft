import { PluginActionKind } from "@loft/domain/Access";
import type { PluginAction } from "@loft/domain/Access";
import { showHidden } from "@loft/domain/hiddenText";
import {
  choosing,
  chosenIn,
  enteredAtFirst,
  filled,
  nextOpen,
  NOTHING_DONE,
  NOTHING_SAID,
  questionStep,
  saidInWords,
  saidTo,
  saidWith,
} from "#/requests/form.ts";
import { CredentialRef } from "@loft/domain/Credential";
import type { FormField } from "@loft/domain/Request";
import { ProjectId } from "@loft/domain/Project";
import { problemWithAnswer } from "@loft/domain/Request";
import { expect, it } from "vite-plus/test";

import { asked as titleOf, describeAnswer, describeLeave, pageOf } from "#/requests/requests.ts";

const field = (name: string, type: FormField["type"], more: Partial<FormField> = {}): FormField => ({
  name,
  label: name,
  required: false,
  type,
  ...more,
});
const options = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
];
const fields = [
  field("name", { _tag: "Text" }, { required: true }),
  field("at", { _tag: "Text", format: "date-time" }, { default: "2026-12-24T10:30:00Z" }),
  field("count", { _tag: "Number", integer: true }, { default: 3 }),
  field("sure", { _tag: "Boolean" }, { default: true }),
  field("one", { _tag: "Choice", options, several: false }, { default: "b" }),
  field("some", { _tag: "Choice", options, several: true }, { default: ["a"] }),
];

it("says what became of a secret that was asked for, without the store that it is in", () => {
  const ask = { _tag: "Credential", kind: "secret", purpose: "To publish", service: "GitHub" } as const;
  const ref = CredentialRef.make("loft/github-token");
  expect(describeAnswer(ask, { _tag: "Given", ref })).toBe("You gave the agent github-token for GitHub");
  expect(describeAnswer(ask, { _tag: "Declined", note: "Use the mirror" })).toBe(
    "You didn't give the agent a token for GitHub: Use the mirror",
  );
  expect(problemWithAnswer(ask, { _tag: "Approved" })).toBeDefined();
  expect(problemWithAnswer(ask, { _tag: "Given", ref })).toBeUndefined();
});

it("starts with the defaults, and sends what the server takes", () => {
  const { values, problems } = filled(fields, { name: "loft" });
  expect(problems.size).toBe(0);
  expect(values).toEqual({
    name: "loft",
    at: "2026-12-24T10:30:00.000Z",
    count: 3,
    sure: true,
    one: "b",
    some: ["a"],
  });
  expect(
    problemWithAnswer({ _tag: "Form", from: "x", message: "", fields }, { _tag: "Filled", values }),
  ).toBeUndefined();
});

it("leaves out what was left empty, and names what is wrong", () => {
  const { values, problems } = filled(fields, { at: "", count: "4x", sure: false, one: "", some: [] });
  expect(values).toEqual({ count: "4x", sure: false });
  expect([...problems.keys()]).toEqual(["name", "count"]);
});

it("does not start with a default that does not fit", () => {
  expect(enteredAtFirst(field("n", { _tag: "Number", integer: true }, { default: 1.5 }))).toBe("");
  expect(enteredAtFirst(field("c", { _tag: "Choice", options, several: false }, { default: "z" }))).toBe("");
});

it("opens only pages of the web", () => {
  expect(pageOf("https://github.com/login?x=1")).toEqual({ href: "https://github.com/login?x=1", host: "github.com" });
  // What only looks like a known host is shown as what it is.
  expect(pageOf("https://github.com@evil.example/")?.host).toBe("evil.example");
  expect(["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "nonsense"].map(pageOf)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

it("hides nothing of what an agent wrote", () => {
  expect(showHidden("rm \u202Etxt\u0007\nnext")).toBe("rm ⟨U+202E⟩txt⟨U+0007⟩\nnext");
  for (const [hidden, sign] of [
    ["\u200B", "⟨U+200B⟩"],
    ["\u{E0041}", "⟨U+E0041⟩"],
    ["\u00AD", "⟨U+00AD⟩"],
    ["\u2060", "⟨U+2060⟩"],
    ["\u0085", "⟨U+0085⟩"],
    ["\uFE01", "⟨U+FE01⟩"],
  ]) {
    expect(showHidden(`Tell it: go on${hidden}.`)).toBe(`Tell it: go on${sign}.`);
  }
  expect(showHidden("Їжак 👩‍💻 ❤️")).toBe("Їжак 👩‍💻 ❤️");
});

/** As it stands in the thread: what was allowed, and then by whom. */
const lineOf = (
  ask: Parameters<typeof describeLeave>[0],
  answer: Parameters<typeof describeLeave>[1],
  { label, actions = [] }: { readonly label?: string; readonly actions?: ReadonlyArray<PluginAction> } = {},
) => {
  const { title, by } = describeLeave(ask, answer, { actions, label, projectNamed: () => "Harbour" });
  return `${title} | ${by}`;
};
const once = { _tag: "Approved" } as const;

it("says in a line what was allowed, and by whom", () => {
  const command = { _tag: "Approval", action: { kind: "command.run", target: "nimbus", detail: "gh api" } } as const;
  const label = "Look at the app";
  const approver = { name: "Small model", reason: "you asked to mend it" };
  expect(lineOf(command, { _tag: "Approved", approver }, { label })).toBe(
    "Allowed · Look at the app | by the small model",
  );
  expect(lineOf(command, { _tag: "Declined", approver }, { label })).toBe(
    "Not allowed · Look at the app | by the small model",
  );
  expect(lineOf(command, once, { label })).toBe("Allowed · Look at the app | by you");
  // Whoever reads it sees why the call was not done all the same.
  const { by } = describeLeave(command, once, { actions: [], projectNamed: () => undefined, isLate: true });
  expect(by).toBe("by you later");
  // Or a program in their place, by the name of its access.
  expect(lineOf(command, { ...once, access: "CI" }, { label })).toBe("Allowed · Look at the app | by CI");
  // Where the call is not known, such as one of a subagent.
  expect(lineOf(command, once)).toBe("Allowed to run a command in nimbus | by you");
  const things = [{ _tag: "Own", what: "commands" }] as const;
  const place = { _tag: "Project", projectId: ProjectId.make("harbour") } as const;
  const lasting = { _tag: "Until", endsAt: 1, as: "today" } as const;
  expect(lineOf(command, { ...once, longer: { things, place, lasting } }, { label })).toBe(
    "Allowed · Look at the app | by you, in Harbour until tonight",
  );
  expect(lineOf(command, { _tag: "Declined", longer: { things, place, lasting: { _tag: "Turn" } } }, { label })).toBe(
    "Not allowed · Look at the app | by you, for this turn",
  );
});

it("says what a call needed besides, and not what the call is", () => {
  const attach = { _tag: "Approval", action: { kind: "environment.attach", target: "nimbus", detail: "" } } as const;
  expect(lineOf(attach, once, { label: "Look at the app" })).toBe("Allowed to work in nimbus | by you");
  // In the words of the plugin while it runs, and by its name else.
  const kind = PluginActionKind.make("shelf.drop");
  const drop = { _tag: "Approval", action: { kind, target: "vase", detail: "" } } as const;
  const words = { kind, title: "Drop what is precious", does: "drop from the shelf", usual: "ask" } as const;
  expect(lineOf(drop, once, { actions: [words] })).toBe("Allowed to drop from the shelf: vase | by you");
  expect(lineOf(drop, once)).toBe("Allowed to do shelf.drop: vase | by you");
});

it("says of a build of loft what it was made of", () => {
  const build = { _tag: "Build", isApp: false, version: "0.1.0", branch: "own-build", migrations: [] } as const;
  const asked = { by: [], lines: [], steps: [] };
  const ask = { _tag: "Install", of: { ...build, commit: "c0ffee1-dirty" }, what: "", asked } as const;
  expect(lineOf(ask, once)).toBe(
    "Allowed to run its build of Loft (own-build · c0ffee1 with uncommitted changes) | by you",
  );
  const other = { ...ask, of: { ...build, branch: null, commit: "c0ffee1" } } as const;
  expect(lineOf(other, { _tag: "Declined", note: "Later" })).toBe(
    "Not allowed to run its build of Loft (c0ffee1) | by you",
  );
});

it("has numbers choose in the first field without a choice, and stay where several are chosen", () => {
  const all = [
    field("first", { _tag: "Choice", options, several: false }),
    field("words", { _tag: "Text" }),
    field("many", { _tag: "Choice", options, several: true }),
    field("last", { _tag: "Choice", options, several: false }),
  ];
  const after = (entered: Record<string, string | string[]>, at?: string) =>
    choosing(all, { ...NOTHING_DONE, entered, ...(at === undefined ? {} : { at }) })?.name;
  expect(after({})).toBe("first");
  expect(after({ first: "a" }, "first")).toBe("many");
  expect(after({ first: "a", many: ["a"] }, "many")).toBe("many");
  expect(after({ first: "a", many: ["a"], last: "b" }, "last")).toBe("last");
  expect(choosing([field("words", { _tag: "Text" })], NOTHING_DONE)).toBeUndefined();
});

it("lets go of a choice that is pressed again", () => {
  const [one, some] = [false, true].map((several) => field("x", { _tag: "Choice", options, several }));
  expect(one && [chosenIn(one, "", "a"), chosenIn(one, "a", "b"), chosenIn(one, "a", "a")]).toEqual(["a", "b", ""]);
  expect(some && [chosenIn(some, ["a"], "b"), chosenIn(some, ["a", "b"], "a")]).toEqual([["a", "b"], ["b"]]);
});

const QUESTION = {
  name: "Database",
  question: "Which database?",
  choices: [{ label: "PostgreSQL" }, { label: "SQLite" }],
  several: false,
};
const MANY = { ...QUESTION, several: true };

it("takes one choice or something else, and both where several can be chosen", () => {
  const chosen = saidWith(QUESTION, NOTHING_SAID, "SQLite");
  const written = saidInWords(QUESTION, chosen, " A file ");
  expect(saidTo(QUESTION, chosen)).toEqual({ chosen: ["SQLite"] });
  expect(saidTo(QUESTION, written)).toEqual({ chosen: [], words: "A file" });
  // The words stay in the field, for who comes back to them.
  const again = saidWith(QUESTION, written, "PostgreSQL");
  expect([again.words, saidTo(QUESTION, again)]).toEqual([" A file ", { chosen: ["PostgreSQL"] }]);

  const both = saidInWords(MANY, saidWith(MANY, saidWith(MANY, NOTHING_SAID, "SQLite"), "PostgreSQL"), "and Redis");
  expect(saidTo(MANY, both)).toEqual({ chosen: ["PostgreSQL", "SQLite"], words: "and Redis" });
  expect(saidTo(MANY, saidWith(MANY, both, "SQLite"))).toEqual({ chosen: ["PostgreSQL"], words: "and Redis" });
});

it("goes on to the next question without an answer, around the end", () => {
  const [yes, no] = [{ chosen: ["a"] }, { chosen: [] }];
  expect([nextOpen([yes, no, no], 0), nextOpen([no, yes, yes], 2), nextOpen([yes, no], 1)]).toEqual([1, 0, undefined]);
});

it("sends once all is answered, or a file is there, and goes on to what is open before that", () => {
  const [yes, no] = [{ chosen: ["a"] }, { chosen: [] }];
  const stepOf = (said: ReadonlyArray<typeof yes>, more: { hasFiles?: boolean; isReady?: boolean } = {}) =>
    questionStep({ said, at: 0, hasFiles: false, isReady: true, ...more });
  expect(stepOf([yes, yes])).toEqual({ _tag: "Send" });
  expect(stepOf([yes, no])).toEqual({ _tag: "Next", question: 1 });
  expect(stepOf([no])).toEqual({ _tag: "Wait" });
  expect(stepOf([no], { hasFiles: true })).toEqual({ _tag: "Send" });
  // What is on its way would come too late.
  expect(stepOf([yes], { hasFiles: true, isReady: false })).toEqual({ _tag: "Wait" });
});

it("says how questions ended", () => {
  const ask = { _tag: "Questions", questions: [QUESTION], isAwaited: false } as const;
  expect(describeAnswer(ask, { _tag: "Withdrawn", by: "agent" })).toBe("Withdrawn by the agent: Which database?");
  expect(describeAnswer(ask, { _tag: "Withdrawn", by: "time" })).toBe("Not answered in time: Which database?");
  expect(describeAnswer(ask, { _tag: "YouDecide" })).toBe("You left it to the agent: Which database?");
});

it("says where something went that was sent as the person", () => {
  const ask = {
    _tag: "Approval",
    action: { kind: "tool.call", target: "slack/send", detail: "After six" },
    letter: { service: "Slack", to: "#tide-worker", within: "Harbour", as: "mira" },
  } as const;
  expect(lineOf(ask, once, { label: "Slack · send" })).toBe("Allowed to send as you to #tide-worker | by you");
});

it("says of a plugin of an agent what it takes the place of", () => {
  const of = { _tag: "Plugin", name: "Tides", version: "0.3.0", before: null, signer: null } as const;
  const ask = { _tag: "Install", of, what: "High water", asked: { by: [], lines: [], steps: [] } } as const;
  expect(titleOf(ask, [])).toBe("Add “Tides” 0.3.0 to Loft?");
  expect(titleOf({ ...ask, of: { ...of, before: "0.2.0" } }, [])).toBe("Replace 0.2.0 with “Tides” 0.3.0?");
  expect(lineOf(ask, once)).toBe("Allowed to add its plugin Tides 0.3.0 | by you");
});
