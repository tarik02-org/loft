import { levelNamed } from "@loft/domain/Level";
import { MadeLevelId } from "@loft/domain/LevelId";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { REPORTED } from "../src/history/Mark.ts";
import { makeAccessHere } from "./support/kits/accessHere.ts";
import { ofOwn, ofTool, ofTools } from "./support/policies.ts";

it.effect("compares both directions of incomparable levels and what the recipient's project allows", () =>
  Effect.gen(function* () {
    const here = yield* makeAccessHere();
    const [a, b] = [yield* here.project(), yield* here.project()];
    const [from, to] = [yield* here.thread(a), yield* here.thread(b)];
    const callId = yield* here.call;
    const ask = (threadId: typeof from, id: typeof to) => here.access.escalation({ threadId, callId }, { id });
    const original = yield* ask(from, to);
    expect(original.lowering).toBeUndefined();
    yield* here.say({ _tag: "Project", projectId: b }, ofOwn("commands", "ask", "dock"));
    expect((yield* ask(to, from)).lowering).toBeDefined();
    expect((yield* ask(from, to)).lowering).toBeUndefined();
    yield* here.say({ _tag: "Project", projectId: b }, ofOwn("bring", "ask", "template/node"));
    expect((yield* ask(to, from)).lowering).toBeDefined();
    yield* here.say({ _tag: "Project", projectId: b }, ofTool("t/a", "allow", "dock"));
    expect((yield* ask(from, to)).lowering).toBeDefined();
    yield* here.say({ _tag: "Project", projectId: b });
    const first = {
      ...levelNamed([], "work"),
      id: MadeLevelId.make(crypto.randomUUID()),
      lines: [ofTool("t/a", "allow")],
    };
    const second = { ...first, id: MadeLevelId.make(crypto.randomUUID()), lines: [ofTool("t/b", "allow")] };
    yield* here.setLevel(first, from);
    yield* here.setLevel(second, to);
    expect((yield* ask(from, to)).lowering).toBeDefined();
    expect((yield* ask(to, from)).lowering).toBeDefined();
    yield* here.setLevel(first, to);
    const same = yield* ask(from, to);
    expect(same.lowering).toBeUndefined();
    expect(same.fingerprint).not.toEqual(original.fingerprint);
  }),
);

it.effect("applies outside grants at the new project rather than reusing those at the source", () =>
  Effect.gen(function* () {
    const here = yield* makeAccessHere();
    const [a, b] = [yield* here.project(), yield* here.project()];
    const threadId = yield* here.thread(a);
    const party = yield* here.outsider([
      { level: "colleague", reach: { _tag: "Projects", projectIds: [a] } },
      { level: "work", reach: { _tag: "Projects", projectIds: [b] } },
    ]);
    yield* here.isWrittenTo(threadId, party);
    const call = { threadId, callId: yield* here.call };
    expect((yield* here.access.escalation(call, { projectId: a, level: undefined })).lowering).toBeUndefined();
    expect((yield* here.access.escalation(call, { projectId: b, level: undefined })).lowering).toBeDefined();
  }),
);

it.effect("has two threads on Full access do the same, also for a report that goes along to the other", () =>
  Effect.gen(function* () {
    const here = yield* makeAccessHere();
    const [threadId, id] = [yield* here.thread(yield* here.project()), yield* here.thread(yield* here.project())];
    yield* here.setLevel(levelNamed([], "full"));
    const ask = Effect.flatMap(here.call, (callId) => here.access.escalation({ threadId, callId }, { id }));
    expect((yield* ask).lowering).toBeUndefined();
    yield* here.isWrittenTo(threadId, ...REPORTED);
    expect((yield* ask).lowering).toBeUndefined();
  }),
);

it.effect("compares a plugin's own default against an explicit restriction for its whole category", () =>
  Effect.gen(function* () {
    const here = yield* makeAccessHere();
    const projectId = yield* here.project();
    const threadId = yield* here.thread(projectId);
    const recipient = yield* here.thread(yield* here.project());
    yield* here.say({ _tag: "Project", projectId }, ofTools("dangerous", "ask"));
    const call = { threadId, callId: yield* here.call };
    expect((yield* here.access.escalation(call, { id: recipient })).lowering).toBeDefined();
  }),
);

it.effect("does not reuse approval for another scope of the same resumed call", () =>
  Effect.gen(function* () {
    const here = yield* makeAccessHere();
    const threadId = yield* here.thread(yield* here.project());
    const call = { threadId, callId: yield* here.call };
    const check = (approvalScope: string) =>
      here.access
        .check(call, { kind: "thread.escalate", target: "Pier", detail: "Go", approvalScope })
        .pipe(Effect.forkChild({ startImmediately: true }));
    const first = yield* check("before");
    yield* here.answer((yield* here.asked(threadId))[0], { _tag: "Approved" });
    yield* Fiber.join(first);
    const again = yield* check("after");
    yield* here.answer((yield* here.asked(threadId))[0], { _tag: "Declined" });
    expect(yield* Effect.isFailure(Fiber.join(again))).toBe(true);
  }),
);
