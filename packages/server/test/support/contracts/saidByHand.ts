import type { Longer } from "@loft/domain/ByHand";
import type { Thing } from "@loft/domain/Permission";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { SaidByHand } from "../../../src/access/SaidByHand.ts";

/** Threads and where they work, wherever that is kept. */
export class WorkGround extends Context.Service<
  WorkGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    readonly project: (inside?: {
      readonly zoneId?: ZoneId;
      readonly parentId?: ProjectId;
    }) => Effect.Effect<ProjectId>;
    /** `isAtWork` is one whose agent is at a turn. */
    readonly thread: (
      projectId: ProjectId,
      more?: { readonly parentId?: ThreadId; readonly isAtWork?: boolean },
    ) => Effect.Effect<ThreadId>;
    /** Another turn begins. */
    readonly nextTurn: (id: ThreadId) => Effect.Effect<void>;
    /** In milliseconds since the epoch, by the clock that says when something is over. */
    readonly now: Effect.Effect<number>;
  }
>()("@loft/server/test/WorkGround") {}

const toolOf = (tool: string): Thing => ({ _tag: "Tool", tool: `kettle/${tool}` });
const GOOD: Longer["lasting"] = { _tag: "Good" };

const say = Effect.fnUntraced(function* (
  threadId: ThreadId,
  tool: string,
  place: Longer["place"],
  { lasting = GOOD, word = "allow" }: { readonly lasting?: Longer["lasting"]; readonly word?: "allow" | "never" } = {},
) {
  const byHand = yield* SaidByHand;
  yield* byHand.say({ threadId }, { things: [toolOf(tool)], place, lasting }, word);
});
/** What counts for a call of the thread, in a place, from the farthest to the nearest: the names of tools. */
const heard = Effect.fnUntraced(function* (
  threadId: ThreadId,
  zoneId: ZoneId,
  ...projectIds: ReadonlyArray<ProjectId>
) {
  const { keptAt, forTurn } = yield* (yield* SaidByHand).here({ threadId }, [{ projectIds, zoneId }]);
  const names = (all: ReturnType<typeof keptAt>[number]) =>
    all.flatMap(({ lines }) =>
      lines.map(({ thing, word }) => `${word} ${thing._tag === "Tool" ? thing.tool.slice("kettle/".length) : "?"}`),
    );
  return { kept: keptAt({ projectIds, zoneId }).map(names), forTurn: names(forTurn) };
});

/** What is promised of what was said by hand, wherever it is kept. */
export const saidByHandContract = <E>(where: Layer.Layer<SaidByHand | WorkGround, E>) => {
  layer(where)("what was said by hand", (it) => {
    /** A project within another one, in a zone. */
    const harbour = Effect.gen(function* () {
      const ground = yield* WorkGround;
      const zoneId = yield* ground.zone;
      const outer = yield* ground.project({ zoneId });
      const inner = yield* ground.project({ zoneId, parentId: outer });
      return { ground, zoneId, outer, inner, threadId: yield* ground.thread(inner, { isAtWork: true }) };
    });

    it.effect("counts in the place that it was said for, and in what is inside of that", () =>
      Effect.gen(function* () {
        const { ground, zoneId, outer, inner, threadId } = yield* harbour;
        yield* say(threadId, "zone", { _tag: "Zone" });
        yield* say(threadId, "outer", { _tag: "Project", projectId: outer });
        yield* say(threadId, "inner", { _tag: "Project", projectId: inner });
        yield* say(threadId, "thread", { _tag: "Thread" }, { word: "never" });
        const beside = yield* ground.thread(outer);
        const elsewhere = yield* ground.zone;
        expect((yield* heard(threadId, zoneId, outer, inner)).kept.slice(1)).toEqual([
          ["allow zone"],
          ["allow outer"],
          ["allow inner"],
          ["never thread"],
        ]);
        expect((yield* heard(beside, zoneId, outer)).kept.slice(1)).toEqual([["allow zone"], ["allow outer"], []]);
        expect((yield* heard(beside, elsewhere, yield* ground.project())).kept.slice(1)).toEqual([[], [], []]);
      }),
    );

    it.effect("counts everywhere where that was said, until it is taken back", () =>
      Effect.gen(function* () {
        const { ground, threadId, zoneId } = yield* harbour;
        const byHand = yield* SaidByHand;
        yield* say(threadId, "everywhere", { _tag: "Everywhere" });
        yield* say(threadId, "everywhere", { _tag: "Everywhere" });
        const other = yield* ground.thread(yield* ground.project());
        const everywhere = Effect.map(heard(other, zoneId), ({ kept }) => kept[0]);
        const before = yield* everywhere;
        const mine = Effect.map(byHand.list, (all) => all.filter(({ place }) => place._tag === "Everywhere"));
        const said = yield* mine;
        // Both, as two people may have said it at once.
        yield* Effect.forEach(said.slice(0, 1), ({ id }) => byHand.takeBack(id));
        expect(before).toEqual(["allow everywhere", "allow everywhere"]);
        expect(said).toMatchObject([
          { thing: toolOf("everywhere"), word: "allow", endsAt: null },
          { thing: toolOf("everywhere") },
        ]);
        expect([yield* everywhere, yield* mine]).toEqual([[], []]);
      }),
    );

    it.effect("is for all of a work, whichever thread of it has asked, and for no other", () =>
      Effect.gen(function* () {
        const { ground, inner, threadId, zoneId } = yield* harbour;
        const child = yield* ground.thread(inner, { parentId: threadId });
        const sibling = yield* ground.thread(inner, { parentId: threadId });
        const other = yield* ground.thread(inner);
        yield* say(child, "work", { _tag: "Thread" });
        const nearest = (id: ThreadId) => Effect.map(heard(id, zoneId, inner), ({ kept }) => kept.at(-1));
        expect([yield* nearest(threadId), yield* nearest(sibling), yield* nearest(other)]).toEqual([
          ["allow work"],
          ["allow work"],
          [],
        ]);
        const all = (yield* (yield* SaidByHand).list).filter(
          ({ thing }) => thing._tag === "Tool" && thing.tool === "kettle/work",
        );
        expect(all).toMatchObject([{ place: { _tag: "Thread", threadId } }]);
      }),
    );

    it.effect("is kept for nothing that the thread is not in", () =>
      Effect.gen(function* () {
        const { ground, threadId } = yield* harbour;
        const strange = yield* ground.project();
        yield* say(threadId, "strange", { _tag: "Project", projectId: strange });
        const all = yield* (yield* SaidByHand).list;
        expect(all.filter(({ thing }) => thing._tag === "Tool" && thing.tool === "kettle/strange")).toEqual([]);
      }),
    );

    it.effect("is over at its time, or with its turn, which no list has", () =>
      Effect.gen(function* () {
        const { ground, inner, threadId, zoneId } = yield* harbour;
        const place: Longer["place"] = { _tag: "Project", projectId: inner };
        const now = yield* ground.now;
        yield* say(threadId, "later", place, { lasting: { _tag: "Until", as: "hour", endsAt: now + 3_600_000 } });
        yield* say(threadId, "turn", place, { lasting: { _tag: "Turn" } });
        // The last one: with each that is said, what is over may be tidied up.
        yield* say(threadId, "past", place, { lasting: { _tag: "Until", as: "hour", endsAt: now - 1000 } });
        const during = yield* heard(threadId, zoneId, inner);
        const all = (yield* (yield* SaidByHand).list).filter(
          (one) => one.place._tag === "Project" && one.place.projectId === inner,
        );
        const beside = yield* heard(yield* ground.thread(inner, { isAtWork: true }), zoneId, inner);
        yield* ground.nextTurn(threadId);
        const after = yield* heard(threadId, zoneId, inner);
        expect(during).toMatchObject({ kept: [expect.anything(), [], ["allow later"], []], forTurn: ["allow turn"] });
        expect(all.map(({ endsAt }) => endsAt)).toEqual([now + 3_600_000]);
        expect([beside.forTurn, after.forTurn]).toEqual([[], []]);
      }),
    );
  });
};
