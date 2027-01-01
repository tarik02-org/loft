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

import { CommentId, ProblemId, ReportId } from "../src/Problem.ts";
import { ProblemStore } from "../src/server/ProblemStore.ts";
import type { NewComment, NewReport } from "../src/server/ProblemStore.ts";

/** Makes what problems are of, wherever that is kept. */
export class ProblemGround extends Context.Service<
  ProblemGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    readonly thread: (zoneId: ZoneId) => Effect.Effect<{ readonly id: ThreadId; readonly projectId: ProjectId }>;
  }
>()("@loft/plugin-problems/test/ProblemGround") {}

const newId = () => crypto.randomUUID();

export const commentBy = (threadId: ThreadId | null): NewComment => ({
  id: CommentId.make(newId()),
  text: "Try again",
  byAgent: threadId !== null,
  threadId,
});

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

    it.effect("keeps edits and unique links without changing what the agents reported", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const zoneId = yield* ground.zone;
        const thread = yield* ground.thread(zoneId);
        const id = yield* opened(zoneId, "One", reportBy(thread));
        const link = "https://example.org/1";
        yield* store.update(id, { title: "Two", severity: "idea", addLink: link });
        yield* store.update(id, { addLink: link });
        yield* store.add(id, reportBy(thread, { severity: "blocked" }));
        expect(yield* store.get(id)).toMatchObject({
          title: "Two",
          severity: "idea",
          links: [link],
          reports: [{ severity: "slowed" }, { severity: "blocked" }],
        });
        yield* store.update(id, { removeLink: link });
        expect((yield* store.get(id))?.links).toEqual([]);
      }),
    );

    it.effect("keeps a comment's source and edits through retries, and deletes it only on its problem", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const zoneId = yield* ground.zone;
        const thread = yield* ground.thread(zoneId);
        const id = yield* opened(zoneId, "One", reportBy(thread));
        const other = yield* opened(zoneId, "Other", reportBy(thread));
        const comment = commentBy(thread.id);
        yield* store.comment(id, comment);
        yield* store.editComment(id, comment.id, "Try later");
        yield* store.comment(id, comment);
        yield* store.editComment(other, comment.id, "Wrong one");
        yield* store.deleteComment(other, comment.id);
        expect((yield* store.get(id))?.comments).toMatchObject([{ ...comment, text: "Try later" }]);
        yield* store.deleteComment(id, comment.id);
        expect((yield* store.get(id))?.comments).toEqual([]);
      }),
    );

    it.effect("deletes reports with their calls and recalculates how bad the problem is", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const zoneId = yield* ground.zone;
        const thread = yield* ground.thread(zoneId);
        const first = reportBy(thread, { severity: "blocked" });
        const next = reportBy(thread);
        const id = yield* opened(zoneId, "One", first);
        yield* store.add(id, next);
        const other = yield* opened(zoneId, "Other", reportBy(thread));
        yield* store.deleteReport(other, first.id);
        expect((yield* store.get(id))?.severity).toBe("blocked");
        yield* store.deleteReport(id, first.id);
        expect(yield* store.madeBy(first)).toBeUndefined();
        expect((yield* store.get(id))?.severity).toBe("slowed");
        yield* store.deleteProblem(id);
        expect(yield* store.get(id)).toBeUndefined();
        expect(yield* store.madeBy(next)).toBeUndefined();
        expect(yield* store.countSince(thread.id, 0)).toBe(1);
      }),
    );

    it.effect("moves comments and links only with the last report", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ProblemStore, yield* ProblemGround];
        const zoneId = yield* ground.zone;
        const thread = yield* ground.thread(zoneId);
        const [one, other, last] = [reportBy(thread), reportBy(thread), reportBy(thread)];
        const from = yield* opened(zoneId, "From", one);
        yield* store.add(from, other);
        const into = yield* opened(zoneId, "Into", last);
        const shared = "https://example.org/1";
        const extra = "https://example.org/2";
        const earlier = commentBy(thread.id);
        const later = commentBy(null);
        yield* store.update(from, { addLink: shared });
        yield* store.update(from, { addLink: extra });
        yield* store.update(into, { addLink: shared });
        yield* store.comment(from, earlier);
        yield* store.comment(into, later);

        yield* store.move(one.id, into);
        expect(yield* store.get(from)).toMatchObject({
          reports: [{ id: other.id }],
          comments: [earlier],
          links: [shared, extra],
        });
        expect(yield* store.get(into)).toMatchObject({ comments: [later], links: [shared] });
        yield* store.move(other.id, into);
        expect(yield* store.get(from)).toBeUndefined();
        expect(yield* store.get(into)).toMatchObject({
          reports: [{ id: one.id }, { id: other.id }, { id: last.id }],
          comments: [earlier, later],
          links: [shared, extra],
        });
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
