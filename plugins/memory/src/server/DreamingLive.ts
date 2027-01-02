import { asked, makeAtomically, orDieAway } from "@loft/database/Store";
import { isOutage } from "@loft/database/statements";
import type { ProjectId, NewPlace } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { Person } from "@loft/plugin/server/Person";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import { Work } from "@loft/plugin/server/Work";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Cron from "effect/Cron";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { DREAM_HOUR } from "../Dream.ts";
import type { DreamPlan, DreamWork } from "../Dream.ts";
import { DREAM, DREAM_PROMPT, scopeKey } from "../Memory.ts";
import { changedPlaces } from "./changedPlaces.ts";
import { quietly } from "./discreetly.ts";
import { dreamOf } from "./dream.ts";
import { Dreaming } from "./Dreaming.ts";
import { makeHosts } from "./dreamHosts.ts";
import type { Hosts } from "./dreamHosts.ts";
import { DreamStore } from "./DreamStore.ts";
import type { PlaceDream } from "./DreamStore.ts";
import { MemoryStore } from "./MemoryStore.ts";
import { scopesOf } from "./reach.ts";

/** How many places have an agent at once, but for those that wait for the person. */
const AT_ONCE = 5;
/** Threads may end on another server, and clocks may be set. */
const LOOK_AGAIN = "1 minute";
const LOOK_AGAIN_MS = 60_000;

const CRONS = { night: `0 ${DREAM_HOUR} * * *`, week: `0 ${DREAM_HOUR} * * 1` } as const satisfies Record<
  DreamPlan["every"],
  string
>;
const nextNight = ({ every, timeZone }: DreamPlan, after: number): number =>
  Cron.next(Cron.parseUnsafe(CRONS[every], timeZone), after).getTime();

const chosenOf = (work: DreamWork | null) => ({
  model: work?.model ?? null,
  effort: work?.effort ?? null,
  option: DREAM.name,
});

/** Its own project from before, while that is inside the same one and has the same environments. */
const keptProject = (
  { projectId }: PlaceDream,
  { known }: Hosts,
  inside: { parentId: ProjectId | null; environmentIds: ReadonlyArray<string> },
) => {
  const project = projectId === null ? undefined : known.get(projectId);
  const has = new Set<string>(project?.environmentIds);
  return project !== undefined &&
    project.parentId === inside.parentId &&
    has.size === inside.environmentIds.length &&
    inside.environmentIds.every((id) => has.has(id))
    ? project.id
    : undefined;
};

export const makeDreaming = Effect.fn("makeDreaming")(function* () {
  const store = yield* DreamStore;
  const memories = yield* MemoryStore;
  const person = yield* Person;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const work = yield* Work;
  const atomically = yield* makeAtomically();
  /** Says that there may be something to do earlier than was known. */
  const stirred = yield* Queue.sliding<void>(1);
  const stir = Effect.asVoid(Queue.offer(stirred, undefined));

  const hostsFor = (dreams: ReadonlyArray<PlaceDream>) => Effect.provideService(makeHosts(dreams), Projects, projects);
  /** Places with something to do that an agent can see. */
  const changedNow = Effect.fnUntraced(function* () {
    const dreams = yield* store.all;
    const changed = changedPlaces(yield* memories.find({}), dreams);
    const hosts = yield* hostsFor(dreams);
    return yield* Effect.filter(changed, (scope) => Effect.map(hosts.hostOf(scope), (host) => host !== undefined));
  });

  const isAtWork = (id: ThreadId | null) =>
    id === null
      ? Effect.succeed(false)
      : threads.get(id).pipe(
          Effect.map(({ state }) => state === "running"),
          Effect.catchTag("NotFound", () => Effect.succeed(false)),
        );

  /** Begins one that waits. */
  const begin = Effect.fnUntraced(function* (dream: PlaceDream, hosts: Hosts) {
    const { place, scope } = dream;
    const host = yield* hosts.hostOf(scope);
    if (host === undefined) {
      return yield* store.end(place);
    }
    const { parentId } = host;
    const environmentIds = parentId === null ? [] : yield* work.environmentsFor(parentId);
    const projectId = keptProject(dream, hosts, { parentId, environmentIds });
    const threadId = yield* work.begin({
      title: `Dream: ${host.name}`,
      place: projectId === undefined ? { parentId, environmentIds } : { projectId },
      ...chosenOf(dream.work),
      isQuiet: true,
      asking: { text: dreamOf(scope, host), standing: null },
    });
    return yield* store.begin(place, { threadId, projectId: (yield* threads.get(threadId)).projectId });
  });

  /** One that cannot begin must keep no other from it. */
  const beginOrSay = (dream: PlaceDream, hosts: Hosts) =>
    begin(dream, hosts).pipe(
      atomically,
      orDieAway,
      Effect.catchTag(["NotFound", "Rejected"], ({ message }) => asked(store.fail(dream.place, message))),
      Effect.catchDefect((defect) =>
        isOutage(defect)
          ? Effect.die(defect)
          : Effect.andThen(
              Effect.logError("A dream did not begin", { defect }),
              asked(store.fail(dream.place, "Loft broke. Its log says why.")),
            ),
      ),
    );

  const round = Effect.gen(function* () {
    // Those whose agent waits for a word of the person hold up nobody.
    const waitsForPerson = new Set(
      Option.getOrElse(yield* Stream.runHead(person.asked), () => []).map(({ threadId }) => threadId),
    );
    yield* Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const { plan, nextAt } = yield* store.lockPlan;
      if (plan !== null && nextAt !== null && nextAt <= now) {
        yield* store.want(yield* changedNow(), null);
        yield* store.setPlan(plan, nextNight(plan, now));
        yield* store.noteLast;
      }
      const all = yield* store.all;
      let working = 0;
      for (const { place, threadId } of all.filter(({ state }) => state === "Working")) {
        if (!(yield* isAtWork(threadId))) {
          yield* store.end(place);
        } else if (threadId !== null && !waitsForPerson.has(threadId)) {
          working += 1;
        }
      }
      const next = all.filter(({ state }) => state === "Waiting").slice(0, Math.max(0, AT_ONCE - working));
      if (next.length > 0) {
        const hosts = yield* hostsFor(all);
        yield* Effect.forEach(next, (dream) => beginOrSay(dream, hosts), { discard: true });
      }
    }).pipe(atomically, quietly);
    const { nextAt } = yield* quietly(asked(store.plan));
    const left = (nextAt ?? Infinity) - (yield* Clock.currentTimeMillis);
    return Math.max(0, Math.min(left, LOOK_AGAIN_MS));
  });

  const stateInDreaming = Effect.gen(function* () {
    const [stored, all] = [yield* store.plan, yield* store.all];
    const count = (state: PlaceDream["state"]) => all.filter((one) => one.state === state).length;
    return {
      ...stored,
      working: count("Working"),
      waiting: count("Waiting"),
      problem: all.find(({ state }) => state === "Failed")?.problem ?? null,
    };
  }).pipe(asked, quietly);

  const changed = Effect.map(changedNow(), ({ length }) => length).pipe(asked, quietly);

  const everywhere = Effect.fn("Dreaming.everywhere")(function* (chosen: DreamWork | null) {
    const count = yield* Effect.gen(function* () {
      yield* store.lockPlan;
      const places = yield* changedNow();
      yield* store.want(places, chosen);
      yield* store.noteLast;
      return places.length;
    }).pipe(atomically, quietly);
    yield* stir;
    return count;
  });

  const at = Effect.fn("Dreaming.at")(function* (place: NewPlace, chosen: DreamWork | null, newId?: string) {
    return yield* Effect.gen(function* () {
      const threadId = yield* work.begin({
        title: "Dream",
        place,
        ...chosenOf(chosen),
        asking: { text: DREAM_PROMPT, standing: null },
      });
      const { projectId } = yield* threads.get(threadId);
      const reach = yield* projects.whereabouts(projectId);
      const withMemories = new Set((yield* memories.find({})).map(({ scope }) => scopeKey(scope)));
      const scopes = scopesOf(reach).filter(
        (scope) => withMemories.has(scopeKey(scope)) || (scope._tag === "Project" && scope.projectId === projectId),
      );
      yield* store.noteBegun(scopes, { threadId, newId });
      return threadId;
    }).pipe(atomically, quietly);
  });

  const begunBy = Effect.fn("Dreaming.begunBy")((newId: string) => quietly(asked(store.begunBy(newId))));

  const planInDreaming = Effect.fn("Dreaming.plan")(function* (plan: DreamPlan | null) {
    yield* quietly(asked(store.setPlan(plan, plan === null ? null : nextNight(plan, yield* Clock.currentTimeMillis))));
    yield* stir;
  });

  const workInDreaming = Effect.gen(function* () {
    yield* Effect.forkScoped(Stream.runForEach(threads.settled, () => stir));
    yield* Effect.forkScoped(Stream.runForEach(person.asked, () => stir));
    return yield* keepLooking({
      round,
      news: Queue.take(stirred),
      broken: "Dream did not look for what is to do",
      afterBroken: LOOK_AGAIN,
    });
  }).pipe(Effect.scoped);

  return Dreaming.of({
    state: stateInDreaming,
    changed,
    everywhere,
    at,
    begunBy,
    plan: planInDreaming,
    work: workInDreaming,
  });
});

export const DreamingLive = Layer.effect(Dreaming, makeDreaming());
