import { CallId } from "@loft/domain/CallId";
import { RequestId } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { askedNotice, waitingIn } from "./asked.ts";
const THREAD = ThreadId.make("0198c0de-0000-7000-8000-000000000001");
const SUBAGENT = ThreadId.make("0198c0de-0000-7000-8000-000000000002");
const SUBAGENTS = [{ id: SUBAGENT, title: "Tides" }];

const question = (name: string, isAwaited: boolean, more: Partial<Request> = {}): Request => ({
  id: RequestId.make(name),
  threadId: THREAD,
  callId: CallId.make(name),
  ask: { _tag: "Questions", questions: [{ name, question: `${name}?`, choices: [], several: false }], isAwaited },
  answer: null,
  createdAt: 0,
  ...more,
});
const waiting = (requests: ReadonlyArray<Request>, ...inSight: ReadonlyArray<string>) =>
  waitingIn({ requests, sightOf: (id) => (inSight.includes(id) ? "in" : "out"), subagents: SUBAGENTS });
const told = (requests: ReadonlyArray<Request>) => {
  const { unseen } = waiting(requests);
  return unseen && askedNotice(unseen, { actions: [], goTo: () => {} });
};

it("tells first of what the agent does nothing without, and by whom it is asked", () => {
  const later = question("Harbour", false);
  expect(told([later, question("Tide", true, { threadId: SUBAGENT })])).toMatchObject({
    tone: "warning",
    title: "Tide?",
    leads: { note: "Subagent Tides · 1 of 2" },
  });
  expect(told([later])).toMatchObject({ tone: "plain", title: "Harbour?" });
});

it("tells of none while one that waits is in sight, and of none that was answered", () => {
  const [tide, harbour] = [question("Tide", true), question("Harbour", true)];
  expect(waiting([tide, harbour], "Harbour")).toMatchObject({ first: tide, seen: harbour, unseen: undefined });
  expect(told([{ ...tide, answer: { _tag: "Withdrawn", by: "agent" } }])).toBeUndefined();
  expect(waitingIn({ requests: [tide], sightOf: () => "comes", subagents: [] }).unseen).toBeUndefined();
});
