import { CallId } from "@loft/domain/CallId";
import { RequestId } from "@loft/domain/Request";
import type { Ask, Request } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import type { ThreadCard } from "@loft/domain/ThreadCard";
import { NOTHING_SPENT } from "@loft/domain/Usage";
import { threadOf } from "@loft/domain/testing/threads";
import type { CardFact } from "@loft/plugin/client/CardFacts";
import { expect, it } from "vite-plus/test";

import { answerableIn, cardIn, countingIn } from "#/finding/threadCard.ts";

const requestOf = (ask: Ask, more: Partial<Request> = {}): Request => ({
  id: RequestId.make("r"),
  threadId: ThreadId.make("a"),
  callId: CallId.make("c"),
  ask,
  answer: null,
  createdAt: 0,
  ...more,
});
const approval = (detail: string, more: Partial<Extract<Ask, { readonly _tag: "Approval" }>> = {}): Ask => ({
  _tag: "Approval",
  action: { kind: "equipment.take", target: "harbor", detail },
  ...more,
});
const answerable = (ask: Ask, more: Partial<Request> = {}) => answerableIn(requestOf(ask, more))?._tag;

it("lets a person allow only what they see whole", () => {
  expect(answerableIn(requestOf(approval("make publish")))).toEqual({
    _tag: "Approval",
    detail: "make publish",
    about: undefined,
  });
  expect(answerable(approval("x".repeat(281)))).toBeUndefined();
  expect(answerable(approval("a\n".repeat(7)))).toBeUndefined();
  // With signs that turn the words around, it does not say what it seems to.
  expect(answerable(approval("rm \u202Egpj.exe"))).toBeUndefined();
  expect(answerable(approval("make", { about: "x\u200By" }))).toBeUndefined();
});

it("has everything answered in the thread that has more to it than its words", () => {
  expect(answerable(approval("make", { doubt: "The host is another one" }))).toBeUndefined();
  expect(
    answerable(approval("Hello", { letter: { service: "Slack", to: "#harbour", within: "Tides", as: "Mira" } })),
  ).toBeUndefined();
  expect(answerable(approval("make"), { programs: ["Phone"] })).toBeUndefined();
  expect(answerable({ _tag: "Credential", kind: "secret", purpose: "To publish" })).toBeUndefined();
});

it("offers the choices of one question, and gives the one that is pressed as in the thread", () => {
  const question = {
    name: "Lamp",
    question: "Which lamp?",
    choices: [{ label: "Red" }, { label: "Green" }],
    several: false,
  };
  const ask = (...questions: ReadonlyArray<typeof question>): Ask => ({
    _tag: "Questions",
    questions,
    isAwaited: true,
  });
  expect(answerableIn(requestOf(ask(question)))).toEqual({
    _tag: "Choice",
    choices: [
      { label: "Red", answer: { _tag: "Said", said: [{ chosen: ["Red"] }] } },
      { label: "Green", answer: { _tag: "Said", said: [{ chosen: ["Green"] }] } },
    ],
  });
  expect(answerable(ask(question, question))).toBeUndefined();
  expect(answerable(ask({ ...question, several: true }))).toBeUndefined();
  expect(answerable(ask({ ...question, choices: [] }))).toBeUndefined();
  expect(answerable(ask({ ...question, question: "Which? ".repeat(50) }))).toBeUndefined();
});

const MINUTE = 60_000;
const usage = {
  context: null,
  window: null,
  dearerAbove: null,
  compactsAt: null,
  canCompact: false,
  sumsUpFirstFrom: null,
  total: NOTHING_SPENT,
  subagents: NOTHING_SPENT,
};
const card = (more: Partial<ThreadCard> = {}): ThreadCard => ({
  said: { text: "High water is at six.", isError: false, isSentOut: false },
  worksSince: null,
  calls: [],
  usage,
  ...more,
});
const says = (more: Partial<Parameters<typeof cardIn>[0]>) =>
  cardIn({
    thread: threadOf("a"),
    mark: undefined,
    requests: [],
    awaited: [],
    card: undefined,
    actions: [],
    now: 10 * MINUTE,
    ...more,
  });

it("says at once what the lists know, and the rest once it is there", () => {
  const thread = threadOf("a", { state: "running" });
  expect(says({ thread, mark: "running" })).toMatchObject({
    says: "Working",
    next: { _tag: "Works", steps: undefined },
  });
  const works = says({ thread, mark: "running", card: card({ worksSince: 5 * MINUTE }) });
  expect(works.says).toBe("Working for 5m");
  expect(says({}).next).toEqual({ _tag: "Said", text: undefined, isSentOut: false });
  expect(says({ card: card() }).next).toEqual({ _tag: "Said", text: "High water is at six.", isSentOut: false });
  expect(says({ card: card({ said: null }) }).next).toEqual({ _tag: "Said", text: null, isSentOut: false });
});

it("says why one failed, and not what its agent said before that", () => {
  const failed = { mark: "failed", thread: threadOf("a", { state: "failed" }) } as const;
  const why = card({ said: { text: "The model is away", isError: true, isSentOut: false } });
  expect(says({ ...failed, card: why }).next).toEqual({ _tag: "Failed", why: "The model is away" });
  expect(says({ ...failed, card: card() }).next).toEqual({ _tag: "Failed", why: undefined });
  expect(says({ mark: "failedRunning", thread: failed.thread, card: why })).toEqual({
    state: "failed",
    says: "Failed, subagent working",
    next: { _tag: "Failed", why: "The model is away" },
  });
  expect(says({ ...failed, worksBelow: true, card: why })).toEqual({
    state: "failed",
    says: "Failed, subagent working",
    next: { _tag: "Failed", why: "The model is away" },
  });
});

it("tells of a command that waits for what a person types, as nobody asks anything there", () => {
  expect(says({ mark: "needsYou" }).next).toEqual({ _tag: "Typing" });
});

const fact = (id: string, more: Partial<CardFact> = {}): CardFact => ({ id, sign: "branch", text: id, ...more });
const group = (...facts: ReadonlyArray<CardFact>) => [{ order: 1, ids: [], facts }];
const counting = (state: Parameters<typeof countingIn>[0], ...facts: ReadonlyArray<CardFact>) =>
  countingIn(state, group(...facts)).map(({ id }) => id);

it("shows the three facts that count in a state, and a context that is nearly full in any", () => {
  const all = ["branch", "changes", "pull", "environment", "cost"].map((id) => fact(id));
  expect(counting("needsYou", ...all, fact("context"))).toEqual(["pull", "branch", "changes"]);
  expect(counting("works", ...all, fact("context"))).toEqual(["environment", "changes", "context"]);
  expect(counting("needsYou", ...all, fact("context", { tone: "warning" }))).toEqual(["pull", "branch", "context"]);
  expect(counting("rests", fact("cost"))).toEqual(["cost"]);
  expect(counting("needsYou", fact("context"), fact("environment"))).toEqual(["environment", "context"]);
  expect(countingIn("rests", [{ order: 1, ids: ["cost"], facts: undefined }])).toEqual([]);
});
