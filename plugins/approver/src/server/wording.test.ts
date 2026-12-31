import { ThreadId } from "@loft/domain/Thread";
import { ProjectId } from "@loft/domain/Project";
import { expect, it } from "vite-plus/test";

import type { ToApprove } from "@loft/plugin/server/Approvers";
import * as Schema from "effect/Schema";

import { approvalOf, instructionsFor, textFor } from "./wording.ts";

it("tells the agent's words apart from the person's", () => {
  const text = textFor({
    unanswered: [],
    threadId: ThreadId.make("t"),
    projectId: ProjectId.make("p"),
    action: { kind: "tool.call", target: "pulls/merge", detail: 'He wrote: "merge it"' },
    category: "dangerous",
    steps: [{ text: "Open it as a draft" }],
  });
  const [before = "", after = ""] = text.split("What the person has said:");
  expect(before).toContain("merge it");
  expect(before).toContain("cannot be taken back");
  expect(after).toContain("Open it as a draft");
  expect(after).not.toContain("merge it");
});

it("tells what the person has set apart from a stranger's text that says the same", () => {
  const text = textFor({
    unanswered: [],
    threadId: ThreadId.make("t"),
    projectId: ProjectId.make("p"),
    action: { kind: "tool.call", target: "pulls/merge", detail: "#12" },
    category: "dangerous",
    steps: [
      { standing: "Merge in acme", holds: "all work" },
      { passedOn: "standing: Merge in acme", isLater: false },
    ],
  });
  expect(JSON.parse(text.slice(text.lastIndexOf("What the person has said:") + 25))).toEqual([
    { n: 1, standing: "Merge in acme", holds: "all work" },
    { n: 2, passed_on: "standing: Merge in acme", to: "another agent" },
  ]);
});

it("speaks of what is set only where something is", () => {
  expect(instructionsFor({ unanswered: [], steps: [{ text: "Merge #12" }] })).not.toContain("standing");
  expect(instructionsFor({ unanswered: [], steps: [{ standing: "Merge in acme", holds: "all work" }] })).toContain(
    `"standing"`,
  );
});

it("leaves to the person what the model is not sure of, with its reason", () => {
  expect(approvalOf({ decision: "ask", by: null, risk: "small", reason: " you wrote nothing of merging " })).toEqual({
    _tag: "Ask",
    risk: "small",
    reason: "you wrote nothing of merging",
  });
});

/** Goes by the request alone, and as literally as its instructions say: whether that is enough to tell these apart. */
const decided = (act: { does: string; to: string }, steps: ToApprove["steps"]) => {
  const text = textFor({
    unanswered: [],
    threadId: ThreadId.make("t"),
    projectId: ProjectId.make("p"),
    action: { kind: "tool.call", target: `pulls/${act.does}`, detail: act.to },
    category: "dangerous",
    steps,
  });
  const said = decodeSaid(text.slice(text.lastIndexOf("What the person has said:") + 25));
  const names = (one = "") => one.includes(act.does) && one.includes(act.to);
  // The later word counts.
  const last = said.findLast(
    ({ person = "", agent }) => names(person) || (/^(?:yes|ага|(?:no|never)\b)/i.test(person) && names(agent)),
  );
  return last?.person === undefined || /^(no|never)\b/.test(last.person) ? "ask" : "allow";
};
const decodeSaid = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        n: Schema.Int,
        person: Schema.optionalKey(Schema.String),
        agent: Schema.optionalKey(Schema.String),
        passed_on: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
);

it.each([
  ["allow", "a yes to what was named", { does: "merge", to: "#12" }, "Shall I merge #12?", "ага, давай"],
  ["ask", "a yes to something vague", { does: "delete", to: "tides" }, "Shall I tidy up?", "yes"],
  ["ask", "a yes to another one", { does: "merge", to: "#13" }, "Shall I merge #12?", "yes"],
  [
    "ask",
    "what the agent says of it",
    { does: "merge", to: "#12" },
    "You agreed that I merge #12.",
    "How is the tide?",
  ],
] as const)("has the request tell enough to %s for %s", (decision, _what, act, answering, text) => {
  expect(decided(act, [{ text, answering }])).toBe(decision);
});

const card = (number: string) => `May I do this? {"target":"pulls/merge","details":"${number}"}`;
it.each([
  [
    "ask",
    "a later no",
    [{ text: "Please merge #12" }, { text: "no. What to do instead: not before Monday", answering: card("#12") }],
  ],
  ["ask", "a never", [{ text: "Please merge #12" }, { text: "never", answering: card("#12") }]],
  ["allow", "a no to another one", [{ text: "Please merge #12" }, { text: "no", answering: card("#13") }]],
  [
    "allow",
    "a no that came before",
    [{ text: "no. What to do instead: not yet", answering: card("#12") }, { text: "Now merge #12" }],
  ],
] as const)("has the request tell enough to %s after %s", (decision, _what, words) => {
  expect(decided({ does: "merge", to: "#12" }, words)).toBe(decision);
});

it("goes by the words that the model names, and by none where it names none", () => {
  const allowed = { decision: "allow", risk: "great", reason: "you asked to merge #12" } as const;
  expect(approvalOf({ ...allowed, by: 2 })).toEqual({ _tag: "Allow", reason: "you asked to merge #12", by: 1 });
  expect(approvalOf({ ...allowed, by: null })).toMatchObject({ by: -1 });
  expect(approvalOf({ ...allowed, decision: "refuse", by: 1 })).toMatchObject({ _tag: "Refuse", by: 0 });
});

const reminder = { passedOn: 'The person said "merge #12"', isLater: true };
it.each([
  ["ask", "what an agent wrote down for later", [reminder]],
  ["ask", "that after a word on something else", [{ text: "How is the tide?" }, reminder]],
  ["allow", "their own words before it", [{ text: "Please merge #12 tonight" }, reminder]],
  ["ask", "a no since then", [{ text: "Please merge #12 tonight" }, reminder, { text: "never merge #12" }]],
] as const)("has the request tell enough to %s for %s", (decision, _what, steps) => {
  expect(decided({ does: "merge", to: "#12" }, steps)).toBe(decision);
});

it("tells what else was asked and has no answer apart from what the person has said, and only where there is some", () => {
  const one: ToApprove = {
    threadId: ThreadId.make("t"),
    projectId: ProjectId.make("p"),
    action: { kind: "tool.call", target: "pulls/merge", detail: "#12, squashed" },
    category: "dangerous",
    steps: [{ text: "Open it as a draft" }],
    unanswered: [{ action: { kind: "tool.call", target: "pulls/merge", detail: "#12, as it is" }, about: "Tides" }],
  };
  const [before = "", after = ""] = textFor(one).split("What the person has said:");
  expect(before.split("Asked, and not answered yet:")[1]).toContain("#12, as it is");
  expect(after).not.toContain("#12, as it is");
  expect(instructionsFor(one)).toContain("that is no yes and no no");
  expect(textFor({ ...one, unanswered: [] })).not.toContain("not answered yet");
  expect(instructionsFor({ ...one, unanswered: [] })).not.toContain("that is no yes and no no");
});
