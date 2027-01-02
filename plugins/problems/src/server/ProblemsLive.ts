import { once } from "@loft/database/once";
import { ask, asked, makeAtomically } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import { evidentSecret } from "@loft/domain/evidentSecret";
import { withoutHidden } from "@loft/domain/hiddenText";
import { inLine } from "@loft/domain/setOff";
import { AT_HAND } from "@loft/domain/Thread";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import type { ProjectId } from "@loft/domain/Project";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import { Wants } from "@loft/plugin/server/Wants";
import { Work } from "@loft/plugin/server/Work";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  ANSWERED,
  CommentId,
  isWaiting,
  LONGEST_TEXT,
  LONGEST_TITLE,
  ProblemId,
  ReportId,
  worstOf,
} from "../Problem.ts";
import type { Severity, ProblemUpdate } from "../Problem.ts";
import { ProblemGone } from "../ProblemRpcs.ts";
import { quietly } from "./discreetly.ts";
import { isSameError, likelyAmong, signatureOf } from "./likeness.ts";
import { reportedTo, shortOf } from "./problemText.ts";
import { NotReported, Problems } from "./Problems.ts";
import type { Given, Reported, Reporter } from "./Problems.ts";
import { ProblemStore } from "./ProblemStore.ts";
import { checkedText, checkedUpdate, invalid } from "./triage.ts";
import type { KeptProblem } from "./ProblemStore.ts";

const blockedBy = (reports: KeptProblem["reports"]) => [
  ...new Set(
    reports.flatMap(({ severity, threadId }) => (severity === "blocked" && threadId !== null ? [threadId] : [])),
  ),
];

const DAY = 86_400_000;
/** New reports of a thread within a day, so that one that goes in circles does not fill the page. */
export const MOST_A_DAY = 10;

const refused = (message: string) => new NotReported({ message });

const secretIn = (texts: ReadonlyArray<string | null>): string | undefined =>
  texts.flatMap((text) => (text === null ? [] : (evidentSecret(text) ?? []))).at(0);
const cleaned = (text: string, longest: number): string => Excerpt.start(withoutHidden(text).trim(), longest);
const cleanedOr = (text: string | null) => (text === null || text.trim() === "" ? null : cleaned(text, LONGEST_TEXT));

/** What it is compared by with others. */
const wordsOf = ({ title, reports }: Pick<KeptProblem, "title" | "reports">): string =>
  [title, ...reports.flatMap(({ tool, happened }) => [tool ?? "", happened])].join(" ");

const isMine =
  ({ threadId }: Pick<Reporter, "threadId">) =>
  (report: { readonly threadId: ThreadId | null }): boolean =>
    report.threadId === threadId;

export const makeProblems = Effect.fn("makeProblems")(function* () {
  const store = yield* ProblemStore;
  const atomically = yield* makeAtomically();
  const random = yield* SecureRandom.SecureRandom;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const wants = yield* Wants;
  const work = yield* Work;

  const found = Effect.fnUntraced(function* (id: ProblemId) {
    return (yield* asked(store.get(id))) ?? (yield* new ProblemGone({ id }));
  });
  const changing = Effect.fnUntraced(function* (id: ProblemId) {
    yield* store.alone;
    return yield* found(id);
  });

  const named = Effect.fnUntraced(function* (all: ReadonlyArray<KeptProblem>, short: string) {
    const known = all.find(({ id }) => shortOf(id) === shortOf(short.trim()));
    return known ?? (yield* refused(`There is no problem ${inLine(short)} here.`));
  });

  /** What a problem is with one more report: open again, and the person is notified if that is the first to be blocked. */
  const settled = Effect.fnUntraced(function* (id: ProblemId, by: ReportId, severity: Severity) {
    const { state, answer, isByAgent, wanted } = yield* Effect.orDie(found(id));
    const cameBack = state === "done";
    yield* cameBack ? store.answer(id, { state: "open", answer, isByAgent }) : Effect.void;
    const isWanted = severity === "blocked" && wanted === null && (cameBack || (state === "open" && answer === null));
    yield* isWanted ? store.want(id, { by, since: yield* Clock.currentTimeMillis }) : Effect.void;
    return cameBack;
  });

  const reportedOf = Effect.fnUntraced(function* (
    zoneId: ZoneId,
    id: ReportId,
    as: Reported["as"],
    cameBack = false,
    likely: Reported["likely"] = [],
  ) {
    const problem = (yield* store.all(zoneId)).find(({ reports }) => reports.some((one) => one.id === id));
    const report = problem?.reports.find((one) => one.id === id);
    return problem === undefined || report === undefined
      ? yield* Effect.die(new Error("A report was not kept"))
      : ({ as, problem, report, cameBack, likely } satisfies Reported);
  });

  const report = Effect.fnUntraced(function* ({ zoneId, ...call }: Reporter, { title, sameAs, ...given }: Given) {
    yield* store.alone;
    const made = yield* store.madeBy(call);
    if (made !== undefined) {
      return yield* reportedOf(zoneId, made, "new");
    }
    const signature = signatureOf(given);
    const all = yield* store.all(zoneId);
    const known =
      sameAs === undefined
        ? all.find(({ reports }) => reports.some((one) => isSameError(one.signature, signature)))
        : yield* named(all, sameAs);
    const before = known?.reports.find(isMine(call));
    if (known !== undefined && before !== undefined) {
      const severity = worstOf([before.severity, given.severity]);
      yield* store.amend(before.id, { severity, instead: given.instead, wouldHelp: given.wouldHelp });
      return yield* reportedOf(zoneId, before.id, "again", yield* settled(known.id, before.id, severity));
    }
    if ((yield* store.countSince(call.threadId, (yield* Clock.currentTimeMillis) - DAY)) >= MOST_A_DAY) {
      return yield* refused(
        `This thread has reported ${MOST_A_DAY} problems within a day, and that is the most. Tell the rest in your answer.`,
      );
    }
    const id = ReportId.make(yield* random.uuidV4());
    const problemId = known?.id ?? ProblemId.make(yield* random.uuidV4());
    yield* known === undefined ? store.open({ id: problemId, zoneId, title }) : Effect.void;
    yield* store.add(problemId, { ...given, ...call, id, signature });
    const cameBack = yield* settled(problemId, id, given.severity);
    const likely =
      known === undefined ? likelyAmong(`${title} ${given.tool ?? ""} ${given.happened}`, all, wordsOf) : [];
    return yield* reportedOf(zoneId, id, known === undefined ? "new" : "joined", cameBack, likely);
  });

  const amend = Effect.fnUntraced(function* (
    { zoneId, ...call }: Reporter,
    short: string,
    { sameAs, ...change }: Parameters<Problems["Service"]["amend"]>[2],
  ) {
    yield* store.alone;
    const all = yield* store.all(zoneId);
    const from = all.find(({ reports }) =>
      reports.some((one) => isMine(call)(one) && shortOf(one.id) === shortOf(short)),
    );
    const own = from?.reports.find((one) => isMine(call)(one) && shortOf(one.id) === shortOf(short));
    if (from === undefined || own === undefined) {
      return yield* refused(`This thread has no report ${inLine(short)}.`);
    }
    yield* store.amend(own.id, change);
    const into = sameAs === undefined ? from : yield* named(all, sameAs);
    if (into.id === from.id) {
      return yield* reportedOf(zoneId, own.id, "changed");
    }
    yield* from.wanted?.by === own.id ? store.want(from.id, null) : Effect.void;
    yield* store.move(own.id, into.id);
    return yield* reportedOf(zoneId, own.id, "joined", yield* settled(into.id, own.id, own.severity));
  });

  /** Has a notification of it be looked at once more, as it may not hold any longer. */
  const wantIsOver = ({ wanted, reports }: Pick<KeptProblem, "wanted" | "reports">) => {
    const threadId = reports.find(({ id }) => id === wanted?.by)?.threadId;
    return threadId === undefined || threadId === null ? Effect.void : wants.changed(threadId);
  };

  /** Finished subagents are no longer in the app. Resolve their parents in batches, one per level. */
  const rootsOf = Effect.fnUntraced(function* (ids: ReadonlyArray<ThreadId>) {
    const known = new Map<ThreadId, Thread>();
    let missing = new Set(ids);
    while (missing.size > 0) {
      const level = yield* threads.some([...missing]);
      missing = new Set();
      for (const thread of level) {
        known.set(thread.id, thread);
        if (thread.parent !== null && !known.has(thread.parent.threadId)) {
          missing.add(thread.parent.threadId);
        }
      }
    }

    return (reporters: ReadonlyArray<ThreadId>) => {
      const roots = new Set<Thread>();
      for (const id of reporters) {
        let thread = known.get(id);
        while (thread?.parent) {
          thread = known.get(thread.parent.threadId);
        }
        if (thread !== undefined) {
          roots.add(thread);
        }
      }
      return [...roots];
    };
  });

  /** The threads that a report has blocked and that go on with an answer. */
  const waitingFor = Effect.fnUntraced(function* ({ zoneId, reports }: Pick<KeptProblem, "zoneId" | "reports">) {
    const time = yield* Clock.currentTimeMillis;
    const there = new Map((yield* projects.list).map((project) => [project.id, project]));
    const ids = blockedBy(reports);
    const roots = yield* rootsOf(ids);
    return roots(ids).flatMap((thread) => {
      const project = there.get(thread.projectId);
      const goesOn =
        thread.closedAt === null &&
        time - thread.updatedAt < AT_HAND &&
        project?.zoneId === zoneId &&
        project.settled !== true;
      return goesOn ? [thread.id] : [];
    });
  });

  /** Tells them what was said of it, but for the one that has said so. */
  const tellAll = Effect.fnUntraced(function* (
    { title, state, answer, isByAgent, ...problem }: KeptProblem,
    by?: ThreadId,
  ) {
    const blocked = (yield* waitingFor(problem)).filter((id) => id !== by);
    const key = `${problem.id}:${yield* Clock.currentTimeMillis}`;
    yield* Effect.forEach(
      blocked,
      (id) =>
        threads.add(id, [{ key, item: ANSWERED.make({ title, state, answer, isByAgent }) }], {
          wakes: true,
          remember: Effect.void,
        }),
      { discard: true },
    );
    return blocked.length;
  });

  const reportInProblems = Effect.fn("Problems.report")(function* (by: Reporter, given: Given) {
    const { title, wanted, happened, instead, wouldHelp } = given;
    const secret = secretIn([title, wanted, happened, instead, wouldHelp]);
    if (secret !== undefined) {
      return yield* refused(`There is a secret in it: ${secret}. Report it without that.`);
    }
    const told = yield* atomically(
      report(by, {
        ...given,
        title: cleaned(Excerpt.line(title), LONGEST_TITLE),
        wanted: cleaned(wanted, LONGEST_TEXT),
        happened: cleaned(happened, LONGEST_TEXT),
        instead: cleanedOr(instead),
        wouldHelp: cleanedOr(wouldHelp),
      }),
    );
    yield* told.problem.wanted?.by === told.report.id ? wants.changed(by.threadId) : Effect.void;
    return told;
  }, quietly);

  const amendInProblems: Problems["Service"]["amend"] = Effect.fn("Problems.amend")(function* (
    by,
    id,
    { sameAs, instead = null, wouldHelp = null },
  ) {
    const secret = secretIn([instead, wouldHelp]);
    if (secret !== undefined) {
      return yield* refused(`There is a secret in it: ${secret}. Say it without that.`);
    }
    const told = yield* atomically(
      amend(by, id, { sameAs, instead: cleanedOr(instead), wouldHelp: cleanedOr(wouldHelp) }),
    );
    yield* wants.changed(by.threadId);
    return told;
  }, quietly);

  const list = Effect.gen(function* () {
    const all = yield* ask(store.all());
    const roots = yield* rootsOf(all.filter(isWaiting).flatMap(({ reports }) => blockedBy(reports)));
    return all.map(({ reports, wanted: _wanted, comments: _comments, ...line }) =>
      Object.assign(line, {
        tool: reports.find(({ tool }) => tool !== null)?.tool ?? null,
        count: reports.length,
        reports: reports.map(({ id }) => id),
        blocked: isWaiting(line) ? roots(blockedBy(reports)).map((thread) => thread.id) : [],
      }),
    );
  }).pipe(quietly);

  const ofZone = Effect.fn("Problems.ofZone")((id: ZoneId) => quietly(ask(store.all(id))));

  const get = Effect.fn("Problems.get")(function* (id: ProblemId) {
    const { wanted: _wanted, reports, ...problem } = yield* found(id);
    return {
      ...problem,
      reports: reports.map(({ signature: _signature, ...one }) => one),
      waiting: (yield* waitingFor({ ...problem, reports })).length,
    };
  }, quietly);

  const update = Effect.fn("Problems.update")(function* (id: ProblemId, change: ProblemUpdate) {
    yield* atomically(
      Effect.gen(function* () {
        const { links } = yield* changing(id);
        yield* store.update(id, yield* checkedUpdate(change, links));
      }),
    );
  }, quietly);

  const comment: Problems["Service"]["comment"] = Effect.fn("Problems.comment")(function* (id, said, { by, newId }) {
    const text = yield* checkedText(said);
    const commentId = CommentId.make(newId ?? (yield* random.uuidV4()));
    yield* atomically(
      Effect.gen(function* () {
        yield* changing(id);
        yield* store.comment(id, {
          id: commentId,
          text,
          byAgent: by !== undefined,
          threadId: by ?? null,
        });
      }),
    );
  }, quietly);

  const editComment = Effect.fn("Problems.editComment")(function* (id: ProblemId, commentId: CommentId, said: string) {
    const text = yield* checkedText(said);
    yield* atomically(
      Effect.gen(function* () {
        const { comments } = yield* changing(id);
        const before = comments.find((one) => one.id === commentId);
        if (before === undefined) {
          return yield* invalid("This comment is no longer there.");
        }
        if (before.text !== text) {
          yield* store.editComment(id, commentId, text);
        }
      }),
    );
  }, quietly);

  const deleteComment = Effect.fn("Problems.deleteComment")(function* (id: ProblemId, commentId: CommentId) {
    yield* atomically(Effect.andThen(changing(id), store.deleteComment(id, commentId)));
  }, quietly);

  const deleteReport = Effect.fn("Problems.deleteReport")(function* (id: ProblemId, reportId: ReportId) {
    const transfer = yield* atomically(
      Effect.gen(function* () {
        const problem = yield* changing(id);
        const remaining = problem.reports.filter((one) => one.id !== reportId);
        if (remaining.length === problem.reports.length) {
          return;
        }
        if (!remaining.length) {
          return yield* invalid("This is the only report. Delete the problem instead.");
        }
        yield* store.deleteReport(id, reportId);
        if (problem.wanted?.by !== reportId) {
          return;
        }
        const next = remaining.find((one) => one.severity === "blocked" && one.threadId !== null);
        yield* store.want(id, next === undefined ? null : { by: next.id, since: next.at });
        return { problem, next: next?.threadId };
      }),
    );
    if (transfer !== undefined) {
      yield* wantIsOver(transfer.problem);
      if (transfer.next) {
        yield* wants.changed(transfer.next);
      }
    }
  }, quietly);

  const deleteProblem = Effect.fn("Problems.deleteProblem")(function* (id: ProblemId) {
    const before = yield* atomically(Effect.tap(changing(id), () => store.deleteProblem(id)));
    yield* wantIsOver(before);
  }, quietly);

  const answerInProblems: Problems["Service"]["answer"] = Effect.fn("Problems.answer")(function* (
    id,
    { state, answer: said, by },
  ) {
    const answer = said.trim() === "" ? null : withoutHidden(said.trim());
    const secret = secretIn([answer]);
    if (secret !== undefined) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: `The answer contains a secret: ${secret}. Add it to the keychain and write its name instead.`,
      });
    }
    const isByAgent = by !== undefined;
    const before = yield* atomically(
      Effect.gen(function* () {
        const problem = yield* changing(id);
        yield* store.answer(id, { state, answer, isByAgent });
        yield* store.want(id, null);
        return problem;
      }),
    );
    yield* wantIsOver(before);
    const isSame = before.state === state && before.answer === answer;
    const saysNothing = state === "open" && answer === null;
    return isSame || saysNothing ? 0 : yield* tellAll({ ...before, state, answer, isByAgent }, by);
  }, quietly);

  const join = Effect.fn("Problems.join")(function* (id: ProblemId, into: ProblemId) {
    if (id === into) {
      return;
    }
    const { from, to } = yield* atomically(
      Effect.gen(function* () {
        yield* store.alone;
        const [one, other] = [yield* found(id), yield* found(into)];
        if (one.zoneId !== other.zoneId) {
          return yield* new Rejected({
            reason: { _tag: "OutsideZone" },
            detail: "These problems are in different zones",
          });
        }
        yield* Effect.forEach(one.reports, ({ id: moved }) => store.move(moved, into), { discard: true });
        // It is the same report still, so the person is not notified of it again.
        yield* isWaiting(other) && other.wanted === null ? store.want(into, one.wanted) : Effect.void;
        return { from: one, to: other };
      }),
    );
    yield* wantIsOver(from);
    // Those that come to it hear what the others have heard.
    yield* isWaiting(to) ? Effect.void : tellAll({ ...to, reports: from.reports });
  }, quietly);

  const begin: Problems["Service"]["begin"] = Effect.fn("Problems.begin")(
    ({ problemId, text, environmentIds, work: chosen, standing, newId }) =>
      once(
        newId,
        (request) => ask(store.begunBy(request)),
        atomically(
          Effect.gen(function* () {
            const problem = yield* found(problemId);
            const threadId = yield* work.begin({
              title: problem.title,
              place: { parentId: null, environmentIds, zoneId: problem.zoneId },
              model: chosen?.model ?? null,
              effort: chosen?.effort ?? null,
              asking: { text, standing, isPersons: true, request: reportedTo(problem) },
            });
            yield* store.begun(problemId, threadId, newId);
            return threadId;
          }),
        ),
      ).pipe(quietly),
  );

  const wantsIn = Effect.fn("Problems.wantsIn")((id: ThreadId) =>
    quietly(
      Effect.map(ask(store.wantsIn(id)), (all) =>
        all.map(({ by, since }) => ({ id: by, since, says: "Reported a problem that blocks it" })),
      ),
    ),
  );

  const ofProjects = Effect.fn("Problems.ofProjects")((ids: ReadonlyArray<ProjectId>) =>
    quietly(ask(store.ofProjects(ids))),
  );

  return Problems.of({
    report: reportInProblems,
    amend: amendInProblems,
    list,
    ofZone,
    get,
    update,
    comment,
    editComment,
    deleteComment,
    deleteReport,
    deleteProblem,
    answer: answerInProblems,
    join,
    begin,
    wantsIn,
    ofProjects,
  });
});

export const ProblemsLive = Layer.effect(Problems, makeProblems());
