import { expect, layer } from "@effect/vitest";
import { CallId } from "@loft/domain/CallId";
import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { ProblemId, ReportId } from "../src/Problem.ts";
import { ProblemStore } from "../src/server/ProblemStore.ts";
import type { NewReport } from "../src/server/ProblemStore.ts";

/** Makes what problems are of, wherever that is kept. */
export class ProblemGround extends Context.Service<
  ProblemGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    readonly thread: (zoneId: ZoneId) => Effect.Effect<{ readonly id: ThreadId; readonly projectId: ProjectId }>;
  }
>()("@loft/plugin-problems/test/ProblemGround") {}

const newId = () => crypto.randomUUID();

export const reportBy = (
  { id: threadId, projectId }: { readonly id: ThreadId; readonly projectId: ProjectId },
  more: Partial<NewReport> = {},
): NewReport => ({
  id: ReportId.make(newId()),
  threadId,
  projectId,
  callId: CallId.make(newId()),
  signature: null,
  place: null,
  severity: "slowed",
  wanted: "More memory",
  happened: "It can't change that",
  instead: null,
  wouldHelp: null,
  tool: null,
  plugin: null,
  environments: [],
  model: ModelId.make("demo/echo"),
  harness: null,
  loft: "dev",
  ...more,
});

/** What a store of problems promises, wherever it keeps them. */
export const problemStoreContract = <E>(where: Layer.Layer<ProblemStore | ProblemGround, E>) => {
  layer(where)("a store of problems", (it) => {
    const opened = Effect.fnUntraced(function* (zoneId: ZoneId, title: string, report: NewReport) {
      const store = yield* ProblemStore;
      const id = ProblemId.make(newId());
      yield* store.open({ id, zoneId, title });
      yield* store.add(id, report);
      return id;
    });

    it.effect("keeps all that a report says, and finds it by its call", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const zoneId = yield* ground.zone;
        const thread = yield* ground.thread(zoneId);
        const full = reportBy(thread, {
          signature: "bash it # failed",
          place: { threadId: thread.id, position: 4, path: "/text", start: 2, end: 9 },
          instead: "Another sandbox",
          wouldHelp: "A larger one",
          tool: "change_environment",
          plugin: { name: "Sandboxes", version: "1.2.0" },
          environments: ["nimbus", "cube"],
          harness: EngineId.make("pi"),
        });
        const id = yield* opened(zoneId, "No more memory", full);
        const { callId, ...said } = full;
        const kept = yield* store.get(id);
        expect(kept).toMatchObject({ zoneId, title: "No more memory", state: "open", answer: null, reports: [said] });
        expect(yield* store.madeBy({ threadId: thread.id, callId })).toBe(full.id);
        expect(yield* store.madeBy({ threadId: thread.id, callId: CallId.make("another") })).toBeUndefined();
        expect(yield* store.countSince(thread.id, 0)).toBe(1);
        const [report] = kept?.reports ?? [];
        expect(yield* store.countSince(thread.id, (report?.at ?? 0) + 1000)).toBe(0);
        expect(yield* store.ofProjects([thread.projectId])).toEqual([
          { projectId: thread.projectId, zoneId, count: 1 },
        ]);
      }),
    );

    it.effect("has those of a zone alone, the one that was reported last first", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const [here, elsewhere] = [yield* ground.zone, yield* ground.zone];
        const [thread, other] = [yield* ground.thread(here), yield* ground.thread(elsewhere)];
        const first = yield* opened(here, "First", reportBy(thread));
        const second = yield* opened(here, "Second", reportBy(thread));
        yield* opened(elsewhere, "Elsewhere", reportBy(other));
        expect((yield* store.all(here)).map(({ id }) => id)).toEqual([second, first]);
        yield* store.add(first, reportBy(thread));
        expect((yield* store.all(here)).map(({ id }) => id)).toEqual([first, second]);
      }),
    );

    it.effect("changes what is said of a report, and leaves the rest", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const zoneId = yield* ground.zone;
        const report = reportBy(yield* ground.thread(zoneId), { wouldHelp: "Room" });
        const id = yield* opened(zoneId, "One", report);
        yield* store.amend(report.id, { severity: "blocked", instead: "By hand" });
        expect((yield* store.get(id))?.reports).toMatchObject([
          { severity: "blocked", instead: "By hand", wouldHelp: "Room", wanted: "More memory" },
        ]);
      }),
    );

    it.effect("moves reports, and lets go of a problem that has none left", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const zoneId = yield* ground.zone;
        const thread = yield* ground.thread(zoneId);
        const [one, other, last] = [reportBy(thread), reportBy(thread), reportBy(thread)];
        const from = yield* opened(zoneId, "From", one);
        yield* store.add(from, other);
        const into = yield* opened(zoneId, "Into", last);
        yield* store.move(one.id, into);
        expect((yield* store.get(from))?.reports.map(({ id }) => id)).toEqual([other.id]);
        yield* store.move(other.id, into);
        expect(yield* store.get(from)).toBeUndefined();
        expect((yield* store.get(into))?.reports.map(({ id }) => id)).toEqual([one.id, other.id, last.id]);
      }),
    );

    it.effect("knows for which report the person is wanted in a thread, also once that has moved", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const zoneId = yield* ground.zone;
        const [thread, beside] = [yield* ground.thread(zoneId), yield* ground.thread(zoneId)];
        const report = reportBy(thread);
        const wanted = { by: report.id, since: 1_700_000_000_000 };
        const id = yield* opened(zoneId, "One", report);
        yield* store.want(id, wanted);
        expect(yield* store.wantsIn(thread.id)).toEqual([wanted]);
        expect(yield* store.wantsIn(beside.id)).toEqual([]);
        const into = yield* opened(zoneId, "Other", reportBy(beside));
        yield* store.want(into, wanted);
        yield* store.move(report.id, into);
        expect(yield* store.wantsIn(thread.id)).toEqual([wanted]);
        yield* store.want(into, null);
        expect(yield* store.wantsIn(thread.id)).toEqual([]);
      }),
    );

    it.effect("keeps the person's answer, and the thread that works on it by the request that began it", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const zoneId = yield* ground.zone;
        const thread = yield* ground.thread(zoneId);
        const id = yield* opened(zoneId, "One", reportBy(thread));
        yield* store.answer(id, { state: "open", answer: "Wait", isByAgent: true });
        expect(yield* store.get(id)).toMatchObject({ state: "open", answer: "Wait", isByAgent: true });
        yield* store.answer(id, { state: "done", answer: "It has 8 GB now", isByAgent: false });
        const request = newId();
        yield* store.begun(id, thread.id, request);
        expect(yield* store.get(id)).toMatchObject({
          state: "done",
          answer: "It has 8 GB now",
          isByAgent: false,
          workThreadId: thread.id,
        });
        expect(yield* store.begunBy(request)).toBe(thread.id);
        expect(yield* store.begunBy(newId())).toBeUndefined();
      }),
    );
  });
};
