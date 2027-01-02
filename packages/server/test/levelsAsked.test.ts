import { PluginActionKind } from "@loft/domain/Access";
import type { CallId } from "@loft/domain/CallId";
import { CredentialRef } from "@loft/domain/Credential";
import { levelNamed } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import { MadeLevelId } from "@loft/domain/LevelId";
import type { LevelId } from "@loft/domain/LevelId";
import type { Line } from "@loft/domain/Permission";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { ownLook } from "../src/access/Access.ts";
import type { Intended } from "../src/access/Access.ts";
import { asking, comesTo, makeAccessHere, outcome } from "./support/kits/accessHere.ts";
import { forTurn } from "./support/longer.ts";
import { ofOwn, ofSet, ofTool, ofTools } from "./support/policies.ts";

// How far the level of a thread has its agent go. What each level says is in `Level.test.ts`.

const at = (isWholeComputer = false) => ({ target: "nimbus", place: { isWholeComputer } });
const RUN: Intended = { kind: "command.run", detail: "ls", ...at() };
const READ: Intended = { kind: "file.read", detail: "tide.txt", ...at() };
const WRITE: Intended = { kind: "file.write", detail: "tide.txt", ...at() };
const START: Intended = { kind: "thread.start", target: "Harbour", detail: "More" };
const onComputer = (action: Intended): Intended => ({ ...action, ...at(true) });

const yes = () => Effect.succeed({ _tag: "Approved" } as const);
/** What an agent is about to type into a command that a call has begun. */
const into = (types: string, callId: CallId): Intended => ({
  kind: "command.type",
  detail: "python3",
  about: `Types: ${types}`,
  during: { callId, about: "Whatever it types" },
  ...at(),
});

const made = (name: string, ...lines: ReadonlyArray<Line>): Level => ({
  id: MadeLevelId.make(crypto.randomUUID()),
  name,
  lines,
  replacedBy: null,
});
/** An agent at work whose thread has this level. */
const working = Effect.fnUntraced(function* (level: LevelId) {
  const here = yield* makeAccessHere();
  const projectId = yield* here.project({ zoneId: yield* here.zone });
  const id = yield* here.thread(projectId, { isAtWork: true });
  yield* here.setLevel(levelNamed([], level), id);
  return { here, projectId, id };
});

it.effect("reads on Ask, and asks for all else by the name of the level", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("ask");
    expect(yield* comesTo(here, id, READ)).toBe("may");
    for (const action of [RUN, WRITE, START]) {
      const { request, came } = yield* asking(here, id, action);
      expect(request.ask).toMatchObject({
        action: { kind: action.kind, target: action.target },
        asked: { by: [{ kind: "level", name: "Ask first" }] },
      });
      expect(came).toContain("declined");
    }
  }),
);

it.effect("looks around on Read, runs what leaves nothing behind, and is refused all else without asking anybody", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("read");
    expect(yield* comesTo(here, id, READ)).toBe("may");
    const call = { threadId: id, callId: yield* here.call };
    expect(yield* here.access.check(call, RUN)).toEqual({ inSandbox: true });
    expect(yield* here.access.check(call, ownLook({ name: "list_events", detail: "" }))).toEqual({});
    for (const action of [WRITE, START]) {
      const refused = yield* Effect.flip(here.access.check(call, action));
      expect(refused).toMatchObject({ isRefused: true });
      expect(refused.message).toContain("(Read only) does not allow this");
    }
  }),
);

it.effect("frees all commands of a turn where the person says so, also on a whole computer, and none after it", () =>
  Effect.gen(function* () {
    for (const level of ["ask", "colleague"] as const) {
      const { here, id } = yield* working(level);
      const run = onComputer(RUN);
      const { request, came } = yield* asking(here, id, run, (asked) => forTurn(asked, -1));
      expect(request.programs).toBeUndefined();
      expect(came).toBe("may");
      expect(yield* comesTo(here, id, { ...run, detail: "cat tide.txt" })).toBe("may");
      yield* here.nextTurn(id);
      expect((yield* asking(here, id, run)).came).toContain("declined");
    }
  }),
);

it.effect("asks once for what an agent types into one command, and again for another one", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("ask");
    const [first, second] = [yield* here.call, yield* here.call];
    // What was allowed of commands is no leave for this, and a no is for that once.
    expect((yield* asking(here, id, RUN, yes)).came).toBe("may");
    expect((yield* asking(here, id, into("1", first))).came).toContain("declined");
    const { request, came } = yield* asking(here, id, into("2", first), yes);
    expect(came).toBe("may");
    expect(request.ask).toMatchObject({
      action: { kind: "command.type", detail: "python3" },
      about: "Whatever it types",
    });
    expect(yield* comesTo(here, id, into("3", first))).toBe("may");
    expect((yield* asking(here, id, into("4", second))).came).toContain("declined");
    // Somebody else has a hand in it: that yes was for the agent as the person has it work.
    yield* here.isWrittenTo(id, yield* here.outsider([{ level: "ask", reach: { _tag: "Everywhere" } }]));
    expect((yield* asking(here, id, into("5", first), yes)).request.ask).toMatchObject({ about: "Types: 5" });
    expect((yield* asking(here, id, into("6", first))).came).toContain("declined");
    yield* here.isWrittenTo(id);
    expect(yield* comesTo(here, id, into("7", first))).toBe("may");
    // And on Read there is none of it, whatever was said before.
    yield* here.setLevel(levelNamed([], "read"), id);
    const call = { threadId: id, callId: yield* here.call };
    expect(yield* here.access.check(call, into("8", first))).toEqual({ inSandbox: true });
  }),
);

it.effect("asks again for an evicted command but keeps permission for one still in use", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("ask");
    const active = into("1", yield* here.call);
    const oldest = into("2", yield* here.call);
    const others = yield* Effect.forEach(Array.from({ length: 1024 - 2 }), () =>
      Effect.map(here.call, (call) => into("3", call)),
    );
    const call = { threadId: id, callId: yield* here.call };
    const waiting = yield* Effect.forkChild(here.access.checkAll(call, [active, oldest, ...others]), {
      startImmediately: true,
    });
    yield* here.answer((yield* here.asked(id))[0], { _tag: "Approved" });
    yield* Fiber.join(waiting);

    expect(yield* comesTo(here, id, active)).toBe("may");
    yield* asking(here, id, into("4", yield* here.call), yes);
    expect(yield* comesTo(here, id, active)).toBe("may");
    expect((yield* asking(here, id, oldest)).came).toContain("declined");
  }),
);

it.effect("asks on Ask for a credential that the person gave too", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("ask");
    const key = CredentialRef.make("loft/deploy-key");
    yield* here.give(id, key);
    const { request } = yield* asking(here, id, { kind: "credential.use", target: key, detail: "make deploy" });
    expect(request.ask).toMatchObject({ asked: { by: [{ kind: "level", name: "Ask first" }] } });
  }),
);

it.effect("asks for whole computers on Colleague, and for nothing within a sandbox", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("colleague");
    for (const action of [RUN, READ, WRITE]) {
      expect(yield* comesTo(here, id, action)).toBe("may");
      const { request } = yield* asking(here, id, onComputer(action));
      expect(request.ask).toMatchObject({ asked: { lines: [{ _tag: "Own", what: "computers" }] } });
    }
  }),
);

it.effect("looks around by itself on Colleague, where it asks for what others have to read", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("colleague");
    const call = { threadId: id, callId: yield* here.call };
    expect(yield* here.access.check(call, ownLook({ name: "list_events", detail: "" }))).toEqual({});
    const theirs: Intended = {
      kind: "tool.call",
      target: "tracker/list",
      detail: "",
      of: { tool: "tracker/list", category: "read" },
    };
    expect((yield* asking(here, id, theirs)).came).toContain("declined");
  }),
);

it.effect("answers on every level, also for others, but where something is said of that very tool or its set", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* working("work");
    const answer: Intended = {
      kind: PluginActionKind.make("quay.send"),
      target: "Harbour",
      detail: "",
      of: { tool: "quay/send", category: "write" },
      isAnswer: true,
    };
    const levels = [...(["read", "ask", "colleague", "work", "full"] as const)].map((level) => levelNamed([], level));
    for (const level of levels) {
      yield* here.setLevel(level, id);
      expect(yield* comesTo(here, id, answer)).toBe("may");
      yield* here.isWrittenTo(id, yield* here.outsider([{ level: "read", reach: { _tag: "Everywhere" } }]));
      expect(yield* comesTo(here, id, answer)).toBe("may");
      yield* here.isWrittenTo(id);
    }
    yield* here.setLevel(made("Quiet", ofTool("quay/send", "never")), id);
    expect(yield* comesTo(here, id, answer)).toContain("(Quiet) does not allow this");
    yield* here.setLevel(made("Slow", ofTools("write", "never"), ofSet("quay", "ask")), id);
    expect((yield* asking(here, id, answer)).came).toContain("declined");
    // A policy too, which a level that says nothing of it does not loosen.
    yield* here.setLevel(levelNamed([], "full"), id);
    yield* here.say({ _tag: "Project", projectId }, ofTool("quay/send", "never", "Harbour"));
    expect(yield* comesTo(here, id, answer)).toContain("do not allow this");
  }),
);

it.effect("looks at an open question again once the thread has another level", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("ask");
    const run = onComputer(RUN);
    const askedAnew = Effect.fnUntraced(function* () {
      yield* here.setLevel(levelNamed([], "ask"), id);
      const waiting = yield* here.check(id, run);
      yield* here.asked(id);
      return waiting;
    });
    const freed = yield* askedAnew();
    yield* here.setLevel(levelNamed([], "full"), id);
    expect(outcome(yield* Fiber.join(freed))).toBe("may");
    yield* here.asked(id, 0);

    const refused = yield* askedAnew();
    yield* here.setLevel(made("Night shift", ofOwn("commands", "never")), id);
    expect(outcome(yield* Fiber.join(refused))).toContain("(Night shift) does not allow this");

    const stays = yield* askedAnew();
    yield* here.setLevel(levelNamed([], "colleague"), id);
    const [again] = yield* here
      .asked(id)
      .pipe(
        waitUntil("the question by its new level", ([one]) =>
          one?.ask._tag === "Approval" ? one.ask.asked?.by[0]?.name === "Colleague" : false,
        ),
      );
    expect(again?.ask).toMatchObject({ asked: { lines: [{ _tag: "Own", what: "computers" }] } });
    yield* here.answer(again, { _tag: "Declined" });
    expect(outcome(yield* Fiber.join(stays))).toContain("declined");
  }),
);

it.effect("asks about all sides of one thing on one card, and its yes is for each of them", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("ask");
    const call = { threadId: id, callId: yield* here.call };
    const using: Intended = { kind: "credential.use", target: "loft/tides", detail: "For tides", isPartOf: true };
    const connecting: Intended = { kind: "server.connect", detail: "serve", about: "It gets loft/tides", ...at() };
    const waiting = yield* Effect.forkChild(here.access.checkAll(call, [connecting, using]), {
      startImmediately: true,
    });
    const [request] = yield* here.asked(id).pipe(waitUntil("the card", (all) => all.length > 0));
    expect(request?.ask).toMatchObject({
      action: { kind: "server.connect", target: "nimbus", detail: "serve" },
      about: "It gets loft/tides",
      asked: { lines: [ofOwn("commands", "ask").thing, ofOwn("credentials.use", "ask").thing] },
    });
    yield* here.answer(request, { _tag: "Approved" });
    yield* Fiber.join(waiting);
    // By itself it is named.
    const { request: alone } = yield* asking(here, id, using);
    expect(alone.ask).toMatchObject({ action: { kind: "credential.use", target: "loft/tides", detail: "For tides" } });
  }),
);

it.effect("refuses what cannot be done in a sandbox where commands are to run in one", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("read");
    const connecting: Intended = { kind: "server.connect", detail: "serve", isNeverInSandbox: true, ...at() };
    expect(yield* comesTo(here, id, connecting)).toContain("(Read only) does not allow this");
  }),
);

it.effect("holds a policy that says never on Full too", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* working("full");
    expect(yield* comesTo(here, id, RUN)).toBe("may");
    yield* here.say({ _tag: "Project", projectId }, ofOwn("commands", "never", "nimbus"));
    expect(yield* comesTo(here, id, RUN)).toContain("settings do not allow this");
    expect(yield* comesTo(here, id, { ...RUN, target: "laptop" })).toBe("may");
  }),
);

const SEARCH: Intended = { kind: "thread.search", target: "zone", detail: "tides" };
const READ_BEYOND: Intended = { kind: "thread.read", target: "pier", detail: "Read a thread in Pier" };

it.effect("searches and reads beyond the family unasked on Full access alone, and sends nothing there", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("full");
    for (const action of [SEARCH, READ_BEYOND]) {
      expect(yield* comesTo(here, id, action)).toBe("may");
    }
    for (const kind of ["thread.send", "thread.escalate"] as const) {
      const { request } = yield* asking(here, id, { kind, target: "pier", detail: "Go" });
      expect(request.ask).toMatchObject({ asked: { by: [{ kind: "basics" }] } });
    }

    const copy = made("Full access 2", ...levelNamed([], "full").lines);
    for (const level of [...(["ask", "colleague", "work"] as const).map((one) => levelNamed([], one)), copy]) {
      yield* here.setLevel(level, id);
      for (const action of [SEARCH, READ_BEYOND]) {
        expect((yield* asking(here, id, action)).came).toContain("declined");
      }
    }
  }),
);

it.effect("asks or refuses beyond the family on Full access where a policy says so, near or far", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* working("full");
    for (const holding of [{ _tag: "Everywhere" }, { _tag: "Project", projectId }] as const) {
      for (const word of ["ask", "always"] as const) {
        yield* here.say(holding, ofOwn("thread.search", word), ofOwn("thread.read", word));
        for (const action of [SEARCH, READ_BEYOND]) {
          const { request } = yield* asking(here, id, action);
          expect(request.ask).toMatchObject({ asked: { by: [{ kind: "policy" }] } });
        }
      }
      yield* here.say(holding, ofOwn("thread.search", "never"), ofOwn("thread.read", "never"));
      for (const action of [SEARCH, READ_BEYOND]) {
        expect(yield* comesTo(here, id, action)).toContain("settings do not allow this");
      }
      yield* here.say(holding);
    }
  }),
);

it.effect("goes by a policy of one project of a work before what is only a default in another", () =>
  Effect.gen(function* () {
    const { here, id } = yield* working("full");
    const pier = yield* here.project({ zoneId: yield* here.zone });
    const begun = yield* here.thread(pier, { startedBy: id, isAtWork: true });
    yield* here.setLevel(levelNamed([], "full"), begun);
    const report: Intended = { kind: "thread.escalate", target: "harbour", detail: "News", usual: "allow" };
    for (const action of [SEARCH, READ_BEYOND, report]) {
      expect(yield* comesTo(here, begun, action)).toBe("may");
    }

    const asks = (["thread.search", "thread.read", "thread.escalate"] as const).map((what) => ofOwn(what, "ask"));
    yield* here.say({ _tag: "Project", projectId: pier }, ...asks);
    for (const action of [SEARCH, READ_BEYOND, report]) {
      const { request } = yield* asking(here, begun, action);
      expect(request.ask).toMatchObject({ asked: { by: [{ kind: "policy" }] } });
    }
  }),
);

it.effect("does nothing in an environment that a policy keeps away, whatever that is", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* working("full");
    yield* here.say({ _tag: "Project", projectId }, { thing: { _tag: "Equipment", ref: "env/nimbus" }, word: "never" });
    expect(yield* comesTo(here, id, READ)).toContain("settings do not allow this");
    // A word that asks is for bringing it in.
    yield* here.say({ _tag: "Project", projectId }, { thing: { _tag: "Equipment", ref: "env/nimbus" }, word: "ask" });
    expect(yield* comesTo(here, id, READ)).toBe("may");
  }),
);

/** To run one workflow, by a tool that is dangerous. */
const runs = (more: Partial<Intended>): Intended => ({
  kind: PluginActionKind.make("coding.run-workflow"),
  target: "acme/app:tests.yml",
  detail: "",
  of: { tool: "repos/run_workflow", category: "dangerous" },
  ...more,
});

it.effect("keeps what may be allowed for good later, but nothing dangerous that its tool does not say it of", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* working("work");
    const keptOf = Effect.fnUntraced(function* (action: Intended) {
      const { ask } = (yield* asking(here, id, action)).request;
      return ask._tag === "Approval" ? ask.asked?.repeated?.map(({ chain: [thing] }) => thing) : undefined;
    });
    const tests = { _tag: "Tool", tool: "repos/run_workflow", target: "acme/app:tests.yml" };
    const key = CredentialRef.make("loft/kubeconfig");
    expect(yield* keptOf(runs({ mayBeUsual: true }))).toEqual([tests]);
    expect(yield* keptOf(runs({}))).toBeUndefined();
    expect(yield* keptOf(runs({ mayBeUsual: true, isForPerson: true }))).toBeUndefined();
    expect(yield* keptOf(runs({ mayBeUsual: true, isAlwaysAsked: true }))).toBeUndefined();
    expect(yield* keptOf({ kind: "credential.use", target: key, detail: "" })).toEqual([
      { _tag: "Credential", ref: key },
    ]);
    for (const kind of ["credential.reveal", "credential.add"] as const) {
      expect(yield* keptOf({ kind, target: key, detail: "" })).toBeUndefined();
    }
    // Not what somebody else has it do, nor what the level or a hard rule asks.
    yield* here.isWrittenTo(id, yield* here.outsider([{ level: "work", reach: { _tag: "Everywhere" } }]));
    expect(yield* keptOf(runs({ mayBeUsual: true }))).toBeUndefined();
    yield* here.isWrittenTo(id);
    yield* here.say({ _tag: "Project", projectId }, ofTool("repos/run_workflow", "always"));
    expect(yield* keptOf(runs({ mayBeUsual: true }))).toBeUndefined();
    yield* here.say({ _tag: "Project", projectId });
    yield* here.setLevel(levelNamed([], "ask"), id);
    expect(yield* keptOf(runs({ mayBeUsual: true }))).toBeUndefined();
  }),
);
