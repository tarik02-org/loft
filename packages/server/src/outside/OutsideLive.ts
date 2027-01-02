import { ask } from "@loft/database/Store";
import { ChangedRows } from "@loft/domain/Change";
import type { News } from "@loft/domain/Change";
import type { Step } from "@loft/domain/Citation";
import { NotFound, Rejected } from "@loft/domain/error";
import type { Limits } from "@loft/domain/Auth";
import { actsSomewhere } from "@loft/domain/grants";
import type { Project, ProjectId } from "@loft/domain/Project";
import { EVENT_WAKES_PER_HOUR } from "@loft/domain/Settings";
import type { SearchFor } from "@loft/domain/Search";
import type { Model } from "@loft/domain/Model";
import type { Fragment } from "@loft/domain/Reference";
import { allowedIn } from "@loft/domain/whoRuns";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread, ThreadEvent, Turn } from "@loft/domain/Thread";
import { once } from "@loft/database/once";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Struct from "effect/Struct";
import * as Stream from "effect/Stream";

import { neverIn } from "../access/neverSaid.ts";
import { SaidByHand } from "../access/SaidByHand.ts";
import { AgentRunner } from "../agent/AgentRunner.ts";
import { AccessLimits } from "../auth/AccessLimits.ts";
import { AccessLimitsLive } from "../auth/AccessLimitsLive.ts";
import type { Outsider } from "../auth/Auth.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { History } from "../history/History.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { isTold, linkingText, liveWithin, projectsBeside, threadsBeside } from "../history/told.ts";
import { Engines } from "../engines/Engines.ts";
import { Projects } from "../projects/Projects.ts";
import { Search } from "../search/Search.ts";
import { makeHandingOver } from "../starting/newProject.ts";
import { Resumes } from "../threads/Resumes.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import { makeWithin } from "../threads/within.ts";
import { Outside } from "./Outside.ts";
import type { StartFromOutside, StartProjectFromOutside } from "./Outside.ts";
import { projectRefusal } from "./projectRefusal.ts";

/** An agent is not to read a book for each message, whichever way it comes. */
const LONGEST_TEXT = 100_000;
const mustBeShort = (text: string) =>
  text.length > LONGEST_TEXT
    ? new Rejected({ reason: { _tag: "Invalid" }, detail: `A text can have ${LONGEST_TEXT} characters at most.` })
    : Effect.void;

/** What a program outside is told of a project, which is not how it is set up. A field that is added is not told. */
const projectTold = (project: Project, reached: ReadonlySet<ProjectId>): Project => ({
  ...Struct.pick(project, [
    "id",
    "name",
    "isNamed",
    "zoneId",
    "pin",
    "settled",
    "snoozedUntil",
    "createdAt",
    "touchedAt",
  ]),
  parentId: project.parentId !== null && reached.has(project.parentId) ? project.parentId : null,
  settings: {},
  environmentIds: [],
  equipment: [],
  reopenedAt: null,
  settlesOnlyByHand: false,
});

const threadTold = (thread: Thread): Thread =>
  Struct.pick(thread, [
    "id",
    "projectId",
    "title",
    "model",
    "engine",
    "effort",
    "context",
    "held",
    "state",
    "leftCalls",
    "endedCalls",
    "unread",
    "resumesAt",
    "wakesAt",
    "wakesCount",
    "queuedAt",
    "parent",
    "forkedFrom",
    "startedBy",
    "closedAt",
    "createdAt",
    "updatedAt",
  ]);

/** The same of a turn. */
const turnTold = (
  { ordinal, first, state, startedAt, endedAt, usage, isShared, context }: Turn,
  items: Turn["items"],
): Turn => ({ ordinal, first, state, startedAt, endedAt, usage, isShared, context, items });

/** For a token without limits: it has the same tools, and what it writes is no word of the person either. */
const EVERYTHING: Limits = [{ level: "full", reach: { _tag: "Everywhere" } }];

const onlyReads = new Rejected({ reason: { _tag: "Invalid" }, detail: "This access only reads there." });

const tooOften = (what: string) =>
  new Rejected({
    reason: { _tag: "Unavailable" },
    detail: `${what} within an hour, which is as many as its settings allow. Try again later.`,
  });

const isRows = Schema.is(ChangedRows);

const LISTED = ["projects", "threads"] as const;
type Listed = (typeof LISTED)[number];
const isAbout = (topic: Listed) => (news: News) => (typeof news === "string" ? news : news.topic) === topic;

const keyed = <One extends { readonly id: unknown }>(all: ReadonlyArray<One>) =>
  new Map(all.map((one): [One["id"], One] => [one.id, one]));

/** What a watcher has seen of the lists. */
interface Seen {
  readonly projects: ReadonlyMap<ProjectId, Project>;
  readonly threads: ReadonlyMap<ThreadId, Thread>;
}

/** What somebody has to read again who saw a list before: all of it if something is gone, or the rows that changed. */
function toldOf<Topic extends Listed>(topic: Topic, before: Seen[Topic], now: Seen[Topic]): ReadonlyArray<News> {
  const [known, rows]: [ReadonlyMap<string, unknown>, ReadonlyMap<string, unknown>] = [before, now];
  if ([...known.keys()].some((id) => !rows.has(id))) {
    return [topic];
  }
  const ids = [...rows].filter(([id, row]) => !Equal.equals(known.get(id), row)).map(([id]) => id);
  const changed = { topic, ids };
  return ids.length > 0 && isRows(changed) ? [changed] : [];
}

export const makeOutside = Effect.fn("makeOutside")(function* () {
  const byHand = yield* SaidByHand;
  const catalog = yield* Catalog;
  const changes = yield* Changes;
  const events = yield* ThreadEvents;
  const resumes = yield* Resumes;
  const runner = yield* AgentRunner;
  const engines = yield* Engines;
  const handingOver = yield* makeHandingOver();
  const history = yield* History;
  const projects = yield* Projects;
  const search = yield* Search;
  const threads = yield* Threads;
  const threadStore = yield* ThreadStore;

  const within = yield* makeWithin();
  const accessLimits = yield* AccessLimits;
  const limitsNow = ({ id }: Outsider) => Effect.map(accessLimits.of([id]), ([limits]) => limits ?? EVERYTHING);
  const scopeOf = (who: Outsider) => Effect.map(limitsNow(who), (limits) => within([limits]));
  const reached = (who: Outsider) => Effect.flatMap(scopeOf(who), ({ projects: all }) => all);

  const projectsOf = Effect.fn("Outside.projects")(function* (who: Outsider) {
    const all = yield* reached(who);
    const ids = new Set(all.map(({ id }) => id));
    return all.map((project) => projectTold(project, ids));
  });
  const actingIn = Effect.fn("Outside.acting")(function* (who: Outsider) {
    const ids = new Set((yield* Effect.flatMap(scopeOf(who), ({ acting }) => acting)).map(({ id }) => id));
    return (yield* projectsOf(who)).filter(({ id }) => ids.has(id));
  });
  const mustAct = Effect.fnUntraced(function* (who: Outsider, projectId: ProjectId) {
    if (!(yield* actingIn(who)).some(({ id }) => id === projectId)) {
      return yield* onlyReads;
    }
    return undefined;
  });

  const threadsOf = Effect.fn("Outside.threads")(function* (who: Outsider, ids?: ReadonlyArray<ThreadId>) {
    const found = yield* ids === undefined ? ask(threadStore.list) : ask(threadStore.some(ids));
    return (yield* (yield* scopeOf(who)).threads(found)).map(threadTold);
  });
  const threadOf = Effect.fn("Outside.thread")(function* (who: Outsider, id: ThreadId) {
    const [thread] = yield* threadsOf(who, [id]);
    return thread ?? (yield* new NotFound({ entity: "Thread", id }));
  });

  /** An item of a thread in reach, if words at this path in it are told. */
  const toldAt = Effect.fnUntraced(function* ({
    threadId,
    position,
    path,
  }: Pick<Fragment, "threadId" | "position" | "path">) {
    const content = (yield* history.itemAt(threadId, position))?.item.content;
    return content === undefined || !isTold(content, path)
      ? yield* new NotFound({ entity: "Content", id: `${position}${path}` })
      : content;
  });
  const turnsOf = Effect.fn("Outside.turns")((who: Outsider, turns: ReadonlyArray<Turn>) =>
    Effect.flatMap(scopeOf(who), (scope) =>
      Effect.forEach(turns, (turn) => Effect.map(scope.items(turn.items), (items) => turnTold(turn, items))),
    ),
  );

  const mostIn = (id: ProjectId) =>
    Effect.map(projects.equipped(id), ({ settings }) => settings.eventWakesPerHour?.value ?? EVENT_WAKES_PER_HOUR);
  const starting = yield* Semaphore.make(1);
  /** Begins a thread there or a project inside, unless programs have begun as many within the hour as may be. */
  const beginIn = Effect.fnUntraced(function* (
    who: Outsider,
    projectId: ProjectId,
    begin: (most: number) => Effect.Effect<Thread | "tooOften", NotFound | Rejected>,
  ) {
    const most = yield* mostIn(projectId);
    const started = yield* begin(most).pipe(
      Effect.tap((thread) => (thread === "tooOften" ? Effect.void : runner.wake(thread.id))),
      Effect.uninterruptible,
      // Of two who start at once, the second one counts the first.
      (starts) => starting.withPermit(starts),
    );
    return started === "tooOften"
      ? yield* tooOften(`Programs started ${most} threads and projects in this project`)
      : yield* threadOf(who, started.id);
  });
  const mustBegin = Effect.fnUntraced(function* (who: Outsider, projectId: ProjectId, text: string) {
    yield* mustBeShort(text);
    if (!(yield* reached(who)).some(({ id }) => id === projectId)) {
      return yield* new NotFound({ entity: "Project", id: projectId });
    }
    return yield* mustAct(who, projectId);
  });
  const mustLetStart = Effect.fnUntraced(function* (who: Outsider, projectId: ProjectId) {
    const { own, parents } = yield* projects.equipped(projectId);
    const refusal = projectRefusal(own.name, {
      policies: yield* projects.saidIn(projectId),
      byHand: neverIn(yield* byHand.list, { own, parents }),
      levels: yield* (yield* scopeOf(who)).levelsIn(projectId),
    });
    return yield* refusal ?? Effect.void;
  });

  /** Whenever a person changed what some access may. */
  const limited = Stream.unwrap(Effect.map(changes.signals, ({ next }) => Stream.fromEffectRepeat(next))).pipe(
    Stream.filter(({ kind }) => kind === "limited"),
  );
  /** Fails once the thread is out of reach: it has gone elsewhere, or a person has changed the limits. */
  const leaves = (who: Outsider, id: ThreadId) =>
    changes.topics.pipe(
      Stream.filter((news) => news.some(isAbout("projects"))),
      Stream.merge(limited),
      Stream.runForEach(() => threadOf(who, id)),
      Effect.andThen(Effect.never),
    );

  const mayAct = Effect.fn("Outside.mayAct")(function* (who: Outsider) {
    return actsSomewhere(yield* limitsNow(who), yield* catalog.levels);
  });

  const levelsInInOutside = Effect.fn("Outside.levelsIn")((who: Outsider, id: ProjectId) =>
    Effect.flatMap(scopeOf(who), ({ levelsIn }) => levelsIn(id)),
  );

  const itemsInOutside: Outside["Service"]["items"] = Effect.fn("Outside.items")((who, items) =>
    Effect.flatMap(scopeOf(who), (scope) => scope.items(items)),
  );

  const wayInOutside = Effect.fn("Outside.way")((who: Outsider, way: ReadonlyArray<Step>) =>
    Effect.flatMap(scopeOf(who), (scope) => scope.way(way)),
  );

  const contentInOutside = Effect.fn("Outside.content")(function* (
    who: Outsider,
    { threadId, position, path }: Pick<Fragment, "threadId" | "position" | "path">,
  ) {
    yield* threadOf(who, threadId);
    const content = yield* toldAt({ threadId, position, path });
    const part = yield* history.content(threadId, { position, path });
    if (linkingText(content) === "" || !["/text", "/summary"].includes(path)) {
      return part;
    }
    // It may link to what is out of reach, as in its head.
    const [told] = yield* (yield* scopeOf(who)).items([{ content }]);
    return told === undefined ? part : { ...part, text: linkingText(told.content) };
  });

  const mustTell = Effect.fn("Outside.mustTell")((place: Pick<Fragment, "threadId" | "position" | "path">) =>
    Effect.asVoid(toldAt(place)),
  );

  const models = Effect.fn("Outside.models")(function* (who: Outsider) {
    const all = yield* engines.models;
    const usable = new Set<Model>();
    for (const { id } of yield* actingIn(who)) {
      if (usable.size === all.length) {
        break;
      }
      const settings = Option.getOrUndefined(yield* Effect.option(projects.equipped(id)))?.settings;
      if (settings !== undefined) {
        for (const model of allowedIn(settings, all)) {
          usable.add(model);
        }
      }
    }
    return all.filter((model) => usable.has(model));
  });

  const find = Effect.fn("Outside.find")(function* (who: Outsider, wanted: SearchFor) {
    const { projects: inReach, items: tell } = yield* scopeOf(who);
    return yield* search.find(wanted, { limits: { within: (yield* inReach).map(({ id }) => id), tell } });
  });

  const eventsInOutside: Outside["Service"]["events"] = (who, id, known, from) =>
    Stream.unwrap(
      Effect.as(
        threadOf(who, id),
        events.after(id, known, from).pipe(
          // What is told of a change may come after what it is about, so what is stored is not told on trust.
          Stream.tap((event) => (event._tag === "Live" ? Effect.void : threadOf(who, id))),
          Stream.mapEffect((event): Effect.Effect<ThreadEvent> => {
            switch (event._tag) {
              case "Turns": {
                const { _tag, branchId, after } = event;
                return Effect.map(turnsOf(who, event.turns), (turns) => ({ _tag, branchId, after, turns }));
              }
              case "Live": {
                const { partial, tools } = liveWithin(event.live);
                // It comes many times a second, and mostly links to nothing.
                return partial === null || threadsBeside(partial).length + projectsBeside(partial).length === 0
                  ? Effect.succeed({ _tag: "Live", live: { partial, tools } })
                  : Effect.map(
                      Effect.flatMap(scopeOf(who), (scope) => scope.items([{ content: partial }])),
                      ([told]) => {
                        const text = told === undefined ? "" : linkingText(told.content);
                        return { _tag: "Live", live: { partial: { ...partial, text }, tools } };
                      },
                    );
              }
              case "State":
                return Effect.succeed({ _tag: "State", state: event.state });
            }
          }),
          Stream.interruptWhen(leaves(who, id)),
        ),
      ),
    );

  const changesInOutside = (who: Outsider) =>
    Stream.suspend(() => {
      let before: Seen | undefined;
      const look = Effect.fnUntraced(function* (news: ReadonlyArray<News>) {
        const known = before;
        const now = keyed(yield* projectsOf(who));
        const rows = news.flatMap((one) => (typeof one !== "string" && one.topic === "threads" ? one.ids : []));
        const isAll =
          known === undefined ||
          news.includes("threads") ||
          known.projects.size !== now.size ||
          [...now.keys()].some((id) => !known.projects.has(id));
        const found = keyed(yield* threadsOf(who, isAll ? undefined : rows));
        const others = isAll ? [] : [...known.threads].filter(([id]) => !rows.includes(id));
        const threadsNow = new Map([...others, ...found]);
        before = { projects: now, threads: threadsNow };
        return known === undefined
          ? LISTED
          : [...toldOf("projects", known.projects, now), ...toldOf("threads", known.threads, threadsNow)];
      });
      return changes.topics.pipe(
        Stream.filter((news) => news.some((one) => LISTED.some((topic) => isAbout(topic)(one)))),
        // What it reaches may be something else then, with nothing new in it.
        Stream.merge(Stream.map(limited, (): ReadonlyArray<News> => [])),
        Stream.mapEffect(look),
        Stream.filter((news) => news.length > 0),
      );
    });

  const tell: Outside["Service"]["tell"] = Effect.fn("Outside.tell")(function* (who, id, text, options) {
    const { newId, wake = true } = options ?? {};
    yield* mustBeShort(text);
    yield* mustAct(who, (yield* threadOf(who, id)).projectId);
    // Whoever wrote may be gone once it is stored, and it is answered all the same.
    const named = newId === undefined ? {} : { key: `outside:${who.id}:${newId}` };
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const signal = yield* threads.tell(id, { by: { access: who }, text, wake, ...named });
        if (signal) {
          yield* runner.wake(id);
        }
        if (wake) {
          yield* events.publish({ _tag: "Wakes" });
        }
      }),
    );
  });

  const start = Effect.fn("Outside.start")(function* (
    who: Outsider,
    { projectId, text, title, newId, ...choice }: StartFromOutside,
  ) {
    yield* mustBegin(who, projectId, text);
    return yield* beginIn(who, projectId, (most) =>
      once(
        newId,
        (id) => Effect.map(threadsOf(who, [ThreadId.make(id)]), ([made]) => made),
        threads.start("outside", {
          ...choice,
          newId,
          place: { projectId },
          message: { text, access: who },
          ...(title === undefined ? {} : { title }),
          most,
        }),
      ),
    );
  });

  const startProject = Effect.fn("Outside.startProject")(function* (
    who: Outsider,
    { parentId, name, text, environments, ...choice }: StartProjectFromOutside,
  ) {
    yield* mustBegin(who, parentId, text);
    yield* mustLetStart(who, parentId);
    const attached = yield* handingOver.named(parentId, environments, { seesSetup: false });
    const environmentIds = yield* handingOver.withUsual(parentId, attached);
    return yield* beginIn(who, parentId, (most) =>
      threads.start("outside", {
        ...choice,
        place: { parentId, environmentIds, name },
        message: { text, access: who },
        title: name,
        most,
      }),
    );
  });

  const stop: Outside["Service"]["stop"] = Effect.fn("Outside.stop")(function* (who, id) {
    yield* mustAct(who, (yield* threadOf(who, id)).projectId);
    yield* resumes.cancel(id);
    yield* runner.stop(id);
  });

  return Outside.of({
    projects: projectsOf,
    mayAct,
    acting: actingIn,
    levelsIn: levelsInInOutside,
    threads: threadsOf,
    thread: threadOf,
    items: itemsInOutside,
    way: wayInOutside,
    turns: turnsOf,
    content: contentInOutside,
    mustTell,
    models,
    find,
    events: eventsInOutside,
    changes: changesInOutside,
    tell,
    start,
    startProject,
    stop,
  });
});

export const OutsideLive = Layer.effect(Outside, makeOutside()).pipe(Layer.provide(AccessLimitsLive));
