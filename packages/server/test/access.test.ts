import type { Longer } from "@loft/domain/ByHand";
import type { Intended } from "../src/access/Access.ts";
import type { Answer } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { asking, comesTo as cameTo, makeAccessHere, outcome } from "./support/kits/accessHere.ts";
import type { AccessHere } from "./support/kits/accessHere.ts";
import { approved, forTurn, inProject, longer } from "./support/longer.ts";
import { ofCredential, ofTool } from "./support/policies.ts";

const TOOL = "kettle/boil";
const BOIL: Intended = {
  kind: "tool.call",
  target: TOOL,
  detail: "Tea",
  of: { tool: TOOL, category: "dangerous" },
};
const SEE: Intended = { kind: "credential.reveal", target: "loft/shop", detail: "To look at it" };
const DECLINED: Answer = { _tag: "Declined" };

/** Has it asked once, and allows it so. */
const answering = (here: AccessHere, id: ThreadId, how: Parameters<typeof approved>[1]) =>
  Effect.map(
    asking(here, id, BOIL, (request) => approved(request, how)),
    ({ came }) => came,
  );
/** Whether it asks, which is answered with a no. */
const isAsked = (here: AccessHere, id: ThreadId, action: Intended = BOIL) => Effect.as(asking(here, id, action), true);
const comesTo = (here: AccessHere, id: ThreadId, action: Intended = BOIL) => cameTo(here, id, action);

/** A thread at a turn, in a project within another one, in a zone. */
const harbour = Effect.gen(function* () {
  const here = yield* makeAccessHere();
  const zoneId = yield* here.zone;
  const outer = yield* here.project({ zoneId });
  const projectId = yield* here.project({ parentId: outer });
  return { here, zoneId, outer, projectId, id: yield* here.thread(projectId, { isAtWork: true }) };
});

it.effect("tells the agent that the person declined, with what they say, and lets it go on once they agree", () =>
  Effect.gen(function* () {
    const { here, id } = yield* harbour;
    const decline = Effect.fnUntraced(function* (given: Answer) {
      const waiting = yield* here.check(id, BOIL);
      yield* here.answer((yield* here.asked(id))[0], given);
      return outcome(yield* Fiber.join(waiting));
    });
    expect(yield* decline(DECLINED)).toContain("declined");
    expect(yield* decline({ _tag: "Declined", note: "Use the stove instead" })).toContain("Use the stove instead");
    expect(yield* decline({ _tag: "Approved" })).toBe("may");
  }),
);

it.effect("holds in its project and in all that is inside, until it is taken back", () =>
  Effect.gen(function* () {
    const { here, outer, projectId, id } = yield* harbour;
    const waiting = yield* here.check(id, BOIL);
    const [request] = yield* here.asked(id);
    expect(request?.ask).toMatchObject({
      asked: {
        by: [{ kind: "basics" }],
        steps: [
          [{ _tag: "Tool", tool: TOOL }],
          [{ _tag: "Set", set: "kettle", category: "dangerous" }],
          [{ _tag: "Set", set: "kettle" }],
          [{ _tag: "Tools", category: "dangerous" }],
        ],
      },
    });
    yield* here.answer(request, yield* approved(yield* Effect.fromNullishOr(request), { place: inProject(projectId) }));
    const inside = yield* here.thread(yield* here.project({ parentId: projectId }));
    const beside = yield* here.thread(yield* here.project({ parentId: outer }));
    expect(outcome(yield* Fiber.join(waiting))).toBe("may");
    expect(yield* comesTo(here, inside)).toBe("may");
    expect(yield* isAsked(here, beside)).toBe(true);

    const said = yield* here.byHand.list;
    expect(said).toMatchObject([{ thing: { _tag: "Tool", tool: TOOL }, word: "allow", endsAt: null }]);
    yield* Effect.forEach(said, (one) => here.byHand.takeBack(one.id));
    expect(yield* here.byHand.list).toEqual([]);
    expect(yield* isAsked(here, inside)).toBe(true);
  }),
);

it.effect("holds for a turn alone where that was said, and is not in the list", () =>
  Effect.gen(function* () {
    const { here, id } = yield* harbour;
    const waiting = yield* here.check(id, BOIL);
    const [request] = yield* here.asked(id);
    yield* here.answer(request, yield* forTurn(yield* Effect.fromNullishOr(request)));
    yield* Fiber.join(waiting);
    expect(yield* comesTo(here, id)).toBe("may");
    expect(yield* here.byHand.list).toEqual([]);
    yield* here.nextTurn(id);
    expect(yield* isAsked(here, id)).toBe(true);
  }),
);

it.effect("loosens nothing that always asks, and keeps no answer for longer there", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    yield* answering(here, id, {});
    expect(yield* comesTo(here, id)).toBe("may");
    yield* here.say({ _tag: "Project", projectId }, ofTool(TOOL, "always"));
    const waiting = yield* here.check(id, BOIL);
    const [request] = yield* here.asked(id);
    expect(request?.ask).toMatchObject({ asked: { steps: [] } });
    yield* here.answer(request, { _tag: "Approved" });
    yield* Fiber.join(waiting);
    expect(yield* isAsked(here, id)).toBe(true);
  }),
);

it.effect("holds as long as was said, and in the zone or the thread that was said", () =>
  Effect.gen(function* () {
    const { here, zoneId, id } = yield* harbour;
    const beside = yield* here.thread(yield* here.project({ zoneId }));
    const elsewhere = yield* here.thread(yield* here.project({ zoneId: yield* here.zone }));
    const lasting: Longer["lasting"] = { _tag: "Until", as: "hour", endsAt: 3_600_000 };
    yield* answering(here, id, { place: { _tag: "Zone" }, lasting });
    expect(yield* comesTo(here, beside)).toBe("may");
    expect(yield* isAsked(here, elsewhere)).toBe(true);
    yield* TestClock.adjust("1 hour");
    expect(yield* isAsked(here, beside)).toBe(true);
    yield* answering(here, elsewhere, {});
    expect(yield* comesTo(here, elsewhere)).toBe("may");
    expect((yield* here.byHand.list).map(({ place }) => place)).toEqual([{ _tag: "Thread", threadId: elsewhere }]);
  }),
);

it.effect("never does again what was declined for good, whatever is nearer", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    const waiting = yield* here.check(id, BOIL);
    const [request] = yield* here.asked(id);
    const said = yield* longer(yield* Effect.fromNullishOr(request), { place: inProject(projectId) });
    yield* here.answer(request, { _tag: "Declined", longer: said });
    yield* Fiber.join(waiting);
    yield* here.say({ _tag: "Project", projectId }, ofTool(TOOL, "allow"));
    expect(yield* comesTo(here, id)).toContain("do not allow this");
  }),
);

it.effect("lets a policy forbid what was allowed by hand", () =>
  Effect.gen(function* () {
    const { here, projectId, id } = yield* harbour;
    const waiting = yield* here.check(id, SEE);
    const [request] = yield* here.asked(id);
    yield* here.answer(request, yield* approved(yield* Effect.fromNullishOr(request), { place: inProject(projectId) }));
    yield* Fiber.join(waiting);
    expect((yield* here.byHand.list).map(({ thing }) => thing)).toEqual([
      { _tag: "Own", what: "credentials.see", target: "loft/shop" },
    ]);
    expect(yield* comesTo(here, id, SEE)).toBe("may");
    yield* here.say({ _tag: "Project", projectId }, ofCredential("loft/shop", "never"));
    expect(yield* comesTo(here, id, SEE)).toContain("do not allow this");
  }),
);

it.effect("asks nobody any more, as soon as it was allowed there for good, and goes on asking elsewhere", () =>
  Effect.gen(function* () {
    const { here, outer, projectId, id } = yield* harbour;
    const beside = yield* here.thread(yield* here.project({ parentId: outer }));
    const [one, two, stranger] = [
      yield* here.check(id, BOIL),
      yield* here.check(id, BOIL),
      yield* here.check(beside, BOIL),
    ];
    const [first] = yield* here.asked(id, 2);
    yield* here.asked(beside);
    yield* here.answer(first, yield* approved(yield* Effect.fromNullishOr(first), { place: inProject(projectId) }));
    const came = [outcome(yield* Fiber.join(one)), outcome(yield* Fiber.join(two))];
    expect(came).toEqual(["may", "may"]);
    expect(yield* here.byHand.list).toHaveLength(1);
    expect(yield* here.asked(beside)).toHaveLength(1);
    expect(stranger.pollUnsafe()).toBeUndefined();
  }),
);

it.effect("holds a call that waits to a policy that comes meanwhile", () =>
  Effect.gen(function* () {
    const { here, zoneId, id } = yield* harbour;
    const denied = yield* here.check(id, BOIL);
    yield* here.asked(id);
    yield* here.say({ _tag: "Zone", zoneId }, ofTool(TOOL, "never"));
    expect(outcome(yield* Fiber.join(denied))).toContain("do not allow this");
    yield* here.asked(id, 0);
    yield* here.say({ _tag: "Zone", zoneId });
    const allowed = yield* here.check(id, BOIL);
    yield* here.asked(id);
    yield* here.say({ _tag: "Zone", zoneId }, ofTool(TOOL, "allow"));
    expect(outcome(yield* Fiber.join(allowed))).toBe("may");
  }),
);

// A work is the thread that a person began, and all that was started from it, wherever that is.

/** A thread in a project, and one in another project that its agent has started. */
const inTwoProjects = Effect.gen(function* () {
  const here = yield* makeAccessHere();
  const zoneId = yield* here.zone;
  const [harbourId, pier] = [yield* here.project({ zoneId }), yield* here.project({ zoneId })];
  const root = yield* here.thread(harbourId, { isAtWork: true });
  return { here, harbour: harbourId, pier, root, child: yield* here.thread(pier, { startedBy: root, isAtWork: true }) };
});

it.effect("has what is allowed in one thread of a work in all of them, and takes it back in all", () =>
  Effect.gen(function* () {
    const { here, harbour: harbourId, pier, root, child } = yield* inTwoProjects;
    expect(yield* answering(here, child, { place: { _tag: "Thread" } })).toBe("may");
    expect([yield* comesTo(here, child), yield* comesTo(here, root)]).toEqual(["may", "may"]);
    // One that a person began beside them is another work.
    expect(yield* isAsked(here, yield* here.thread(pier))).toBe(true);
    expect(yield* isAsked(here, yield* here.thread(harbourId))).toBe(true);
    const said = yield* here.byHand.list;
    expect(said).toMatchObject([{ place: { _tag: "Thread", threadId: root } }]);
    yield* Effect.forEach(said, ({ id }) => here.byHand.takeBack(id));
    expect([yield* isAsked(here, child), yield* isAsked(here, root)]).toEqual([true, true]);
  }),
);

it.effect("goes by the policies of all places of a work: any that allows does, and any that forbids too", () =>
  Effect.gen(function* () {
    const { here, harbour: harbourId, pier, root, child } = yield* inTwoProjects;
    const says = (projectId: typeof pier, word: "allow" | "always" | "ask" | "never") =>
      here.say({ _tag: "Project", projectId }, ofTool(TOOL, word));
    yield* says(harbourId, "allow");
    yield* says(pier, "ask");
    expect(yield* comesTo(here, child)).toBe("may");
    // Whoever has started something gets no further by it.
    yield* says(pier, "never");
    expect(yield* comesTo(here, root)).toBe("may");
    expect(yield* comesTo(here, child)).toContain("do not allow this");
    yield* says(pier, "allow");
    yield* says(harbourId, "never");
    expect(yield* comesTo(here, child)).toContain("do not allow this");
    yield* says(harbourId, "always");
    expect(yield* isAsked(here, child)).toBe(true);
  }),
);
