import type { Environment } from "@loft/domain/Environment";
import { refOf } from "@loft/domain/Equipment";
import type { EquipmentWord, InstanceRef } from "@loft/domain/Equipment";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { InstanceNames } from "../../../src/catalog/InstanceNames.ts";
import { ProjectStore } from "../../../src/projects/ProjectStore.ts";

export interface ThreadGiven {
  readonly title?: string;
  /** The one that it works for. */
  readonly parentId?: ThreadId;
  readonly startedBy?: ThreadId;
  readonly isWorking?: boolean;
}
export type EnvironmentGiven = Pick<Environment, "id" | "name" | "zones">;

/** Makes what projects have to do with. */
export class ProjectGround extends Context.Service<
  ProjectGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    readonly environment: (...zones: ReadonlyArray<ZoneId>) => Effect.Effect<EnvironmentGiven>;
    /** One that Loft has made for a project. */
    readonly sandbox: (projectId: ProjectId, ...zones: ReadonlyArray<ZoneId>) => Effect.Effect<EnvironmentGiven>;
    /** Has time go by for what is stored. */
    readonly pass: (hours: number) => Effect.Effect<void>;
    readonly thread: (projectId: ProjectId, given?: ThreadGiven) => Effect.Effect<ThreadId>;
  }
>()("@loft/server/test/ProjectGround") {}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
let made = 0;
/** One that no other test has. */
export const newRef = () => refOf("radio", `radio-${(made += 1)}`);
const wordOf = (ref: InstanceRef, isHere = true, by: EquipmentWord["by"] = "person"): EquipmentWord => ({
  ref,
  isHere,
  by,
});
const byRef = (all: ReadonlyArray<EquipmentWord>) =>
  all.toSorted((one, other) => (one.ref < other.ref ? -1 : one.ref > other.ref ? 1 : 0));

const twice = (...words: ReadonlyArray<EquipmentWord>) => [byRef(words), byRef(words)];

/** What a store of projects promises, wherever it keeps them, and those who change what is said of instances there. */
export const projectStoreContract = <E>(where: Layer.Layer<ProjectStore | InstanceNames | ProjectGround, E>) => {
  layer(where)("a store of projects", (it) => {
    const get = Effect.fnUntraced(function* (id: ProjectId) {
      return yield* Effect.fromNullishOr(yield* (yield* ProjectStore).get(id));
    });
    /** One in a zone, or in another one than any that there is. */
    const add = Effect.fnUntraced(function* (parentId: ProjectId | null, name?: string, given?: ZoneId) {
      const zoneId = given ?? (yield* (yield* ProjectGround).zone);
      return yield* (yield* ProjectStore).add({ parentId, zoneId, name });
    });
    /** One within the other, the first at the top. */
    const line = Effect.fnUntraced(function* () {
      const zoneId = yield* (yield* ProjectGround).zone;
      const top = yield* add(null, "Top", zoneId);
      const middle = yield* add(top, "Middle", zoneId);
      return [top, middle, yield* add(middle, "Low", zoneId)] as const;
    });

    it.effect("knows what is inside of what, and in which zone", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const [top, middle, low] = yield* line();
        const { zoneId: before } = yield* get(top);
        const beside = yield* add(null, undefined, before);
        const zoneId = yield* ground.zone;
        yield* store.enter([top, middle], zoneId);
        const newId = crypto.randomUUID();
        const later = yield* store.add({ parentId: middle, zoneId, name: "Later" }, newId);
        const ids = new Set([top, middle, low, later, beside]);
        const listed = (yield* store.list).map(({ id }) => id).filter((id) => ids.has(id));
        const above = yield* store.above([low, middle]);
        const zones = (yield* store.some([low, later, top])).map((one) => one.zoneId);
        const up = (yield* store.upFrom(low)).map(({ id }) => id);
        const down = yield* store.downFrom(middle);
        yield* store.lift(middle);
        expect(yield* get(beside)).toMatchObject({
          name: "New project",
          isNamed: false,
          parentId: null,
          zoneId: before,
        });
        expect(yield* get(middle)).toMatchObject({ name: "Middle", isNamed: true, parentId: top, zoneId });
        // In the order in which they were made.
        expect(listed).toEqual([top, middle, low, beside, later]);
        expect(zones).toEqual([zoneId, before, zoneId]);
        expect(later).toBe(newId);
        expect(above).toBe(top);
        expect(new Set(up)).toEqual(new Set([top, middle, low]));
        expect(new Set(down)).toEqual(new Set([middle, low, later]));
        expect([(yield* get(low)).parentId, (yield* get(later)).parentId]).toEqual([top, top]);
        const branches = (yield* store.branches).filter(({ id }) => id === low || id === top);
        expect(branches).toHaveLength(2);
        expect(branches).toEqual(expect.arrayContaining([{ id: low, parentId: top }]));
      }),
    );

    it.effect("calls one as its first thread until it has a name of its own", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const id = yield* add(null, undefined);
        const first = yield* ground.thread(id, { title: "Tides" });
        yield* ground.thread(id, { title: "Below", parentId: first });
        yield* ground.thread(id, { title: "Second" });
        const names: Array<string> = [];
        const note = Effect.andThen(
          store.followTitle(id),
          Effect.map(get(id), ({ name }) => void names.push(name)),
        );
        yield* note;
        yield* store.setName(id, "Mine");
        yield* note;
        yield* store.setName(id, null);
        const { isNamed } = yield* get(id);
        yield* note;
        expect(names).toEqual(["Tides", "Mine", "Tides"]);
        expect(isNamed).toBe(false);
      }),
    );

    it.effect("keeps what it says and how it is arranged", () =>
      Effect.gen(function* () {
        const store = yield* ProjectStore;
        const id = yield* add(null, "Boats");
        yield* store.setSettings(id, { instructions: "Mind the tide." });
        const before = yield* store.layout(id);
        const isSaved = yield* store.setLayout(id, { panels: {} });
        const all = yield* store.all;
        expect((yield* get(id)).settings).toEqual({ instructions: "Mind the tide." });
        expect(before).toEqual({ id, layout: null });
        expect(isSaved).toBe(true);
        expect(all.layouts).toContainEqual({ id, layout: { panels: {} } });
        expect(all.projects.map((one) => one.id)).toContain(id);
      }),
    );

    it.effect("pins one behind the others, and all in an order that is said", () =>
      Effect.gen(function* () {
        const store = yield* ProjectStore;
        const [one, two, three] = yield* line();
        const pins = Effect.map(Effect.forEach([one, two, three], get), (all) => all.map(({ pin }) => pin));
        yield* store.pinOnly([]);
        for (const id of [two, one, two]) {
          yield* store.setPinned(id, true);
        }
        const added = yield* pins;
        yield* store.setPinned(two, false);
        const left = yield* pins;
        yield* store.pinOnly([three, two]);
        expect(added).toEqual([2, 1, null]);
        expect(left).toEqual([2, null, null]);
        expect(yield* pins).toEqual([null, 2, 1]);
      }),
    );

    it.effect("settles what rests inside too, and opens only the one, with those it is inside of awake again", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const [top, middle, low] = yield* line();
        const works = yield* add(top, "Works");
        yield* ground.thread(middle);
        yield* ground.thread(works, { isWorking: true });
        const settled = Effect.map(Effect.forEach([top, middle, low, works], get), (all) =>
          all.map((one) => one.settled),
        );
        yield* store.settle(top, true);
        const all = yield* settled;
        const within = yield* store.settledIn(top);
        const now = yield* Clock.currentTimeMillis;
        yield* store.snooze(top, now + 60_000);
        yield* store.snooze(low, now + 60_000);
        const { touchedAt } = yield* get(top);
        yield* store.reopen(low, { isFirst: false });
        const woken = yield* get(top);
        const opened = yield* settled;
        yield* store.settle(top, false);
        expect(all).toEqual([true, true, true, null]);
        expect(new Set(within)).toEqual(new Set([top, middle, low]));
        expect(woken).toMatchObject({ snoozedUntil: null, touchedAt });
        expect(opened).toEqual([true, true, null, null]);
        // That somebody is not done with it says nothing of those inside.
        expect(yield* settled).toEqual([false, true, null, null]);
      }),
    );

    it.effect("brings back the project of a thread that a person had settled, and no other", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const [top, , low] = yield* line();
        const id = yield* ground.thread(low);
        yield* store.settle(top, true);
        yield* store.comeBack(id);
        expect((yield* Effect.forEach([top, low], get)).map(({ settled }) => settled)).toEqual([true, null]);
        yield* store.settle(low, false);
        yield* store.comeBack(id);
        expect((yield* get(low)).settled).toBe(false);
      }),
    );

    it.effect("keeps for one alone that it settles only by hand, also once it was settled so with what it is in", () =>
      Effect.gen(function* () {
        const store = yield* ProjectStore;
        const [top, middle, low] = yield* line();
        const seen = Effect.map(Effect.forEach([top, middle, low], get), (all) =>
          all.map(({ settlesOnlyByHand, settled }) => [settlesOnlyByHand, settled]),
        );
        yield* store.setSettlesOnlyByHand(middle, true);
        const said = yield* seen;
        yield* store.settle(top, true);
        const settled = yield* seen;
        yield* store.reopen(middle, { isFirst: true });
        const written = yield* seen;
        yield* store.setSettlesOnlyByHand(middle, false);
        expect({ said, settled, written, after: yield* seen }).toEqual({
          said: [
            [false, null],
            [true, null],
            [false, null],
          ],
          settled: [
            [false, true],
            [true, true],
            [false, true],
          ],
          written: [
            [false, true],
            [true, null],
            [false, true],
          ],
          after: [
            [false, true],
            [false, null],
            [false, true],
          ],
        });
      }),
    );

    it.effect("puts one first that somebody wrote in, and leaves one that came back where it did", () =>
      Effect.gen(function* () {
        const store = yield* ProjectStore;
        const ground = yield* ProjectGround;
        const [top, , low] = yield* line();
        const touched = Effect.map(Effect.forEach([top, low], get), (all) => all.map(({ touchedAt }) => touchedAt));
        const atFirst = yield* get(low);
        const now = yield* Clock.currentTimeMillis;
        yield* store.snooze(top, now + HOUR);
        yield* store.snooze(top, null);
        const [early = 0] = yield* touched;
        yield* store.snooze(top, now + HOUR);
        yield* ground.pass(3);
        const [before = 0] = yield* touched;
        yield* store.snooze(top, null);
        const [after = 0] = yield* touched;
        yield* store.reopen(low, { isFirst: true });
        const [first = 0, second] = yield* touched;
        expect(Math.abs(early - now)).toBeLessThan(MINUTE);
        expect(Math.abs(after - before - HOUR)).toBeLessThan(MINUTE);
        expect(first).toBe(second);
        // By that one knows whether anybody ever wrote there.
        expect(atFirst.touchedAt).toBe(atFirst.createdAt);
        expect((yield* get(low)).createdAt).toBe(atFirst.createdAt);
        expect(Math.abs(first - after - 2 * HOUR)).toBeLessThan(MINUTE);
      }),
    );

    it.effect("knows when a person last wrote in one or reopened it, and not only inside of it", () =>
      Effect.gen(function* () {
        const store = yield* ProjectStore;
        const [top, , low] = yield* line();
        const reopened = Effect.map(Effect.forEach([top, low], get), (all) =>
          all.map(({ reopenedAt }) => reopenedAt !== null),
        );
        yield* store.reopen(low, { isFirst: false });
        yield* store.settle(low, true);
        const before = yield* reopened;
        yield* store.reopen(low, { isFirst: true });
        const written = yield* reopened;
        yield* store.settle(top, false);
        expect({ before, written, after: yield* reopened }).toEqual({
          before: [false, false],
          written: [false, true],
          after: [true, true],
        });
        const { reopenedAt } = yield* get(top);
        yield* store.reopen(top, { isFirst: false });
        expect(yield* get(top)).toMatchObject({ settled: null, reopenedAt });
      }),
    );

    it.effect("removes some with their threads, and none that others are inside of", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const [top, middle, low] = yield* line();
        const ref = newRef();
        const threadId = yield* ground.thread(low);
        yield* store.sayFor(threadId, wordOf(ref), null);
        const refused = yield* Effect.flip(store.remove([middle]));
        const isGone = yield* store.remove([low, middle]);
        expect(refused.reason._tag).toBe("ConstraintError");
        expect(isGone).toBe(true);
        expect(yield* store.remove([low])).toBe(false);
        expect(yield* store.some([top, middle, low])).toMatchObject([{ id: top }]);
        expect(yield* store.wordsOf(threadId)).toEqual([]);
        expect(yield* store.layout(low)).toBeUndefined();
        expect(yield* store.setLayout(low, { panels: {} })).toBe(false);
      }),
    );

    it.effect("knows what is in the way of a zone", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const [a, b, c] = [yield* ground.zone, yield* ground.zone, yield* ground.zone];
        const [top, middle, low] = yield* line();
        const inTheWay = (zoneId: ZoneId) => store.obstacles([top, middle, low], zoneId);
        const nothing = yield* inTheWay(a);
        const both = yield* ground.environment(a, b);
        yield* store.setEnvironments(top, [both.id, both.id]);
        const ref = newRef();
        yield* store.say(middle, wordOf(ref), onlyIn(b, c));
        // What is in all zones, or was sent away, is in the way of none.
        yield* store.say(low, wordOf(newRef()), ALL_ZONES);
        yield* store.say(low, wordOf(newRef(), false), NO_ZONE);
        const thread = yield* ground.thread(low);
        const only = yield* ground.environment(c);
        yield* store.sayFor(thread, wordOf(refOf("env", only.name)), null);
        expect(nothing).toEqual([]);
        expect((yield* get(top)).environmentIds).toEqual([both.id]);
        expect(yield* inTheWay(b)).toEqual([{ name: "Low", what: `env/${only.name}` }]);
        expect(yield* inTheWay(c)).toEqual([{ name: "Top", what: `env/${both.name}` }]);
        expect(yield* inTheWay(a)).toEqual([
          { name: "Low", what: `env/${only.name}` },
          { name: "Middle", what: ref },
        ]);
        const excepted = newRef();
        yield* store.say(top, wordOf(excepted), { _tag: "All", except: [b] });
        expect((yield* inTheWay(b)).map(({ what }) => what)).toEqual([`env/${only.name}`, excepted]);
        expect((yield* inTheWay(a)).map(({ what }) => what)).toEqual([`env/${only.name}`, ref]);
      }),
    );

    it.effect("knows what was made for one alone", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const zoneId = yield* ground.zone;
        const [mine, theirs] = [yield* add(null, "Mine"), yield* add(null, "Theirs")];
        const [sandbox, plain] = [yield* ground.sandbox(mine, zoneId), yield* ground.environment(zoneId)];
        yield* store.setEnvironments(mine, [sandbox.id, plain.id]);
        const both = new Set((yield* get(mine)).environmentIds);
        yield* store.detach(mine, sandbox.name);
        expect(both).toEqual(new Set([sandbox.id, plain.id]));
        expect((yield* get(mine)).environmentIds).toEqual([plain.id]);
        expect(yield* store.madeForOther(mine, [sandbox.id, plain.id])).toBeUndefined();
        expect(yield* store.madeForOther(theirs, [sandbox.id, plain.id])).toBe(sandbox.name);
        expect(yield* store.sandboxes([mine, theirs])).toEqual([{ name: "Mine", what: `env/${sandbox.name}` }]);
        expect(yield* store.sandboxes([theirs])).toEqual([]);
      }),
    );

    it.effect("keeps what a person brought in as theirs, for a project and for a thread with its subagents", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const [one, two] = [newRef(), newRef()];
        const id = yield* add(null, "Words");
        const thread = yield* ground.thread(id);
        const child = yield* ground.thread(id, { parentId: thread });
        const places = [
          (word: EquipmentWord) => store.say(id, word, null),
          (word: EquipmentWord) => store.sayFor(child, word, null),
        ];
        const said = Effect.map(Effect.all([get(id), store.wordsOf(child)]), ([project, [work]]) => [
          project.equipment,
          work?.words,
        ]);
        const seen: Array<unknown> = [];
        for (const words of [
          [wordOf(one), wordOf(two, true, "agent")],
          [wordOf(one, true, "agent"), wordOf(two)],
          [wordOf(one, false, "agent")],
          [wordOf(one, true, "agent")],
        ]) {
          yield* Effect.forEach(places, (say) => Effect.forEach(words, say));
          seen.push(...(yield* said));
        }
        yield* store.forgetFor(child, one);
        expect(seen).toEqual([
          ...twice(wordOf(one), wordOf(two, true, "agent")),
          ...twice(wordOf(one), wordOf(two)),
          ...twice(wordOf(one, false, "agent"), wordOf(two)),
          // Once it was sent away it is of whoever brings it in next.
          ...twice(wordOf(one, true, "agent"), wordOf(two)),
        ]);
        expect((yield* said)[1]).toEqual([wordOf(two)]);
      }),
    );

    it.effect("tells what a thread has from the work that it was begun from, the nearest first", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const [first, second, third] = [newRef(), newRef(), newRef()];
        const env = yield* ground.environment(yield* ground.zone);
        const [from, to] = [yield* add(null, "From"), yield* add(null, "To")];
        yield* store.setEnvironments(from, [env.id]);
        const began = yield* ground.thread(from);
        const child = yield* ground.thread(from, { parentId: began });
        const started = yield* ground.thread(to, { startedBy: child });
        const last = yield* ground.thread(to, { startedBy: started });
        yield* store.say(from, wordOf(first), null);
        yield* store.sayFor(began, wordOf(second), null);
        yield* store.sayFor(began, wordOf(third, true, "agent"), null);
        yield* store.sayFor(started, wordOf(third, false), null);
        const attached = wordOf(refOf("env", env.name));
        expect(yield* store.wordsOf(last)).toEqual([
          { projectId: to, words: [], ofProject: [] },
          { projectId: to, words: [wordOf(third, false)], ofProject: [] },
          {
            projectId: from,
            words: byRef([wordOf(second), wordOf(third, true, "agent")]),
            ofProject: byRef([attached, wordOf(first)]),
          },
        ]);
        // Of all threads there: only those that were begun from another project have more than it, and no environments.
        expect(yield* store.wordsWithin(to)).toEqual(byRef([wordOf(first), wordOf(second)]));
        expect(yield* store.wordsWithin(from)).toEqual(byRef([wordOf(second), wordOf(third, true, "agent")]));
      }),
    );

    it.effect("has a new thread begin with what another one has, and the two go apart from there", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const [one, two] = [newRef(), newRef()];
        const id = yield* add(null, "Forked");
        const from = yield* ground.thread(id);
        const to = yield* ground.thread(id);
        yield* store.sayFor(from, wordOf(one), null);
        yield* store.copyWords(yield* ground.thread(id, { parentId: from }), to);
        yield* store.forgetFor(from, one);
        yield* store.sayFor(from, wordOf(two), null);
        const words = Effect.fnUntraced(function* (thread: ThreadId) {
          return (yield* store.wordsOf(thread))[0]?.words;
        });
        expect([yield* words(from), yield* words(to)]).toEqual([[wordOf(two)], [wordOf(one)]]);
      }),
    );

    it.effect("knows what people bring in often beside each other, until it was declined there", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProjectStore, yield* ProjectGround];
        const [often, taken, rare] = [newRef(), newRef(), newRef()];
        const top = yield* add(null, "Often");
        const inside = [yield* add(top, "1"), yield* add(top, "2")] as const;
        const thread = yield* ground.thread(inside[1]);
        yield* store.say(inside[0], wordOf(often), null);
        yield* store.say(inside[0], wordOf(rare), null);
        yield* store.say(inside[1], wordOf(rare, false), null);
        // Both of it and of its thread is once.
        yield* store.say(inside[1], wordOf(often), null);
        yield* store.sayFor(thread, wordOf(often), null);
        for (const id of inside) {
          yield* store.say(id, wordOf(taken, true, "agent"), null);
        }
        const found = [yield* store.broughtOften(top, 2), yield* store.broughtOften(top, 3)];
        yield* store.decline(top, often);
        yield* store.decline(top, often);
        expect(found).toEqual([[often], []]);
        expect(yield* store.broughtOften(top, 2)).toEqual([]);
        expect(yield* store.broughtOften(top, 1)).toEqual([rare]);
      }),
    );

    it.effect("has nobody find a deleted one, and restores it with those that went with it, where they were", () =>
      Effect.gen(function* () {
        const store = yield* ProjectStore;
        const ground = yield* ProjectGround;
        const [top, middle, low] = yield* line();
        const thread = yield* ground.thread(low);
        const refused = yield* store.setAside([middle]);
        const isGone = yield* store.setAside([middle, low]);
        const meanwhile = {
          one: yield* store.get(middle),
          some: yield* store.some([top, low]),
          listed: (yield* store.list).filter(({ id }) => id === middle || id === low),
          line: yield* store.upFrom(low),
          inside: yield* store.downFrom(top),
          layout: yield* store.layout(low),
          isArranged: yield* store.setLayout(low, null),
        };
        const entry = yield* store.asideOf(thread);
        const together = yield* store.asideWith(middle);
        const isBack = yield* store.restore(middle);
        expect([refused, isGone, isBack]).toEqual([false, true, true]);
        expect({ ...meanwhile, some: meanwhile.some.map(({ id }) => id) }).toEqual({
          one: undefined,
          some: [top],
          listed: [],
          line: [],
          inside: [top],
          layout: undefined,
          isArranged: false,
        });
        expect(entry).toMatchObject({ id: middle, name: "Middle", inside: 1 });
        expect((entry?.until ?? 0) - (entry?.at ?? 0)).toBe(30 * 24 * HOUR);
        expect(new Set(together)).toEqual(new Set([middle, low]));
        expect(yield* store.asideOf(thread)).toBeUndefined();
        expect((yield* store.downFrom(top)).length).toBe(3);
        expect((yield* get(middle)).parentId).toBe(top);
        expect((yield* get(low)).parentId).toBe(middle);
      }),
    );

    it.effect("restores one alone that was deleted before what it was inside of, to the top if that is gone", () =>
      Effect.gen(function* () {
        const store = yield* ProjectStore;
        const [top, middle, low] = yield* line();
        yield* store.setAside([low]);
        yield* store.setAside([top, middle]);
        const entries = (yield* store.aside).filter(({ id }) => [top, middle, low].includes(id));
        yield* store.restore(low);
        const alone = [(yield* get(low)).parentId, (yield* store.some([top, middle])).length];
        yield* store.restore(top);
        const [one, other] = [yield* add(top), yield* add(top)];
        yield* store.setAside([one]);
        yield* store.setAside([top, middle, other]);
        yield* store.remove([top, middle, other]);
        yield* store.restore(one);
        expect(entries.map(({ id, inside }) => [id, inside])).toEqual([
          [top, 1],
          [low, 0],
        ]);
        expect(alone).toEqual([null, 0]);
        expect((yield* get(one)).parentId).toBeNull();
        expect(yield* store.restore(top)).toBe(false);
      }),
    );

    it.effect("tells which were deleted before a time", () =>
      Effect.gen(function* () {
        const store = yield* ProjectStore;
        const [one, two] = [yield* add(null), yield* add(null)];
        yield* store.setAside([one]);
        const at = (yield* Effect.fromNullishOr(yield* store.asideOf(one))).at;
        const mine = (ids: ReadonlyArray<ProjectId>) => ids.filter((id) => id === one || id === two);
        expect(mine(yield* store.asideBefore(at - MINUTE))).toEqual([]);
        expect(mine(yield* store.asideBefore(at + MINUTE))).toEqual([one]);
      }),
    );

    it.effect("goes on with an instance under a new name wherever it is spoken of, and forgets one", () =>
      Effect.gen(function* () {
        const [store, ground, names] = [yield* ProjectStore, yield* ProjectGround, yield* InstanceNames];
        const [old, next, other] = [newRef(), newRef(), newRef()];
        const top = yield* add(null, "Named");
        const id = yield* add(top, "Inside");
        const thread = yield* ground.thread(id);
        yield* store.setSettings(id, { instructions: "Stay.", mains: { radio: old, env: other } });
        yield* names.say(id, old, "on");
        yield* names.say(id, other, "off");
        // Somebody spoke of the new name before anything had it.
        yield* names.say(id, next, "off");
        yield* store.say(id, wordOf(old), null);
        yield* store.say(id, wordOf(next, false), null);
        yield* store.sayFor(thread, wordOf(old), null);
        yield* store.decline(top, old);
        yield* names.rename(old, next);
        const renamed = yield* get(id);
        const words = yield* store.wordsOf(thread);
        const declined = yield* store.broughtOften(top, 1);
        yield* names.forget(next);
        const forgotten = yield* get(id);
        yield* store.say(id, wordOf(next), null);
        expect(renamed.settings).toEqual({
          instructions: "Stay.",
          equipment: { [next]: "on", [other]: "off" },
          mains: { radio: next, env: other },
        });
        expect(renamed.equipment).toEqual([wordOf(next)]);
        expect(words[0]?.words).toEqual([wordOf(next)]);
        expect(declined).toEqual([]);
        expect(forgotten).toMatchObject({ equipment: [], settings: { equipment: { [other]: "off" } } });
        expect(forgotten.settings.mains).toEqual({ env: other });
        // Another one of the name starts anew.
        expect(yield* store.broughtOften(top, 1)).toEqual([next]);
      }),
    );
  });
};
