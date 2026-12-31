import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import { ENV, kindOf, refOf } from "@loft/domain/Equipment";
import type { EquipmentWord, InstanceRef } from "@loft/domain/Equipment";
import { ProjectId, RESTORABLE_DAYS } from "@loft/domain/Project";
import type { Layout, Project } from "@loft/domain/Project";
import { byId, insideOf, lineTo } from "@loft/domain/projectTree";
import type { Settings } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn, NO_ZONE } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlError from "effect/sql/SqlError";

import { InstanceNames } from "../catalog/InstanceNames.ts";
import { ProjectStore } from "./ProjectStore.ts";
import type { Obstacle } from "./ProjectStore.ts";

/** What there is beside projects, as far as they have to do with it. Whoever has the store changes it as they like. */
export interface AroundProjects {
  /** In the order in which they were made. */
  zones: ReadonlyArray<ZoneId>;
  /** Those that are there. */
  environments: ReadonlyArray<Pick<Environment, "id" | "name" | "zones">>;
  /** In the order in which they were made. */
  threads: ReadonlyArray<{
    readonly id: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
    /** The one that it works for. */
    readonly parentId: ThreadId | null;
    /** The one whose agent has started it. */
    readonly startedBy: ThreadId | null;
    /** Whether it works, or waits for an answer. */
    readonly isBusy: boolean;
  }>;
  /** Environments that Loft has made for a project and that go with it. */
  sandboxes: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly projectId: ProjectId }>;
  /** Those that hold everywhere. */
  settings: Settings;
}
export const nothingAround = (): AroundProjects => ({
  zones: [],
  environments: [],
  threads: [],
  sandboxes: [],
  settings: {},
});

interface Word extends EquipmentWord {
  readonly zones: Zones | null;
}
type Words = ReadonlyMap<InstanceRef, Word>;

const NONE: Words = new Map();
const compare = (one: string, other: string) => (one < other ? -1 : one > other ? 1 : 0);
const byRef = (one: EquipmentWord, other: EquipmentWord) => compare(one.ref, other.ref);
const plain = ({ ref, isHere, by }: EquipmentWord): EquipmentWord => ({ ref, isHere, by });
const plainOf = (words: Words) => [...words.values()].map(plain).toSorted(byRef);
/** What a person brought in stays theirs. */
const withWord = (words: Words, word: Word): Words => {
  const before = words.get(word.ref);
  const isTheirs = before?.isHere === true && word.isHere && before.by === "person";
  return new Map(words).set(word.ref, isTheirs ? { ...word, by: "person" } : word);
};
const without = <Key, A>(all: ReadonlyMap<Key, A>, ...keys: ReadonlyArray<Key>): ReadonlyMap<Key, A> =>
  new Map([...all].filter(([key]) => !keys.includes(key)));
const obstaclesIn = (found: ReadonlyArray<Obstacle>): ReadonlyArray<Obstacle> =>
  [...new Map(found.map((one) => [JSON.stringify([one.name, one.what]), one])).values()].toSorted(
    (one, other) => compare(one.name, other.name) || compare(one.what, other.what),
  );
/** Those of a place without what it says of one, or with that said of another. */
const respoken = (settings: Settings, from: InstanceRef, to?: InstanceRef): Settings => {
  const { equipment, mains, ...others } = settings;
  const kind = kindOf(from);
  const level = equipment?.[from];
  const levels = Object.entries(equipment ?? {}).filter(([ref]) => ref !== from);
  const otherMains = Object.entries(mains ?? {}).filter(([one, ref]) => one !== kind || ref !== from);
  const isMain = mains?.[kind] === from;
  return {
    ...others,
    ...(equipment && {
      equipment: Object.fromEntries(to === undefined || level === undefined ? levels : [...levels, [to, level]]),
    }),
    ...(mains && { mains: Object.fromEntries(to === undefined || !isMain ? otherMains : [...otherMains, [kind, to]]) }),
  };
};

const withoutLevel = (settings: Settings, name: string): Settings =>
  settings.equipment === undefined
    ? settings
    : {
        ...settings,
        equipment: Object.fromEntries(Object.entries(settings.equipment).filter(([one]) => one !== name)),
      };

const threadsOf = (around: AroundProjects, id: ProjectId) => around.threads.filter(({ projectId }) => projectId === id);
const named = (around: AroundProjects, ids: ReadonlyArray<EnvironmentId>) =>
  around.environments.filter(({ id }) => ids.includes(id));
/** The thread that a subagent works for, at the end of all others. */
const rootOf = ({ threads }: AroundProjects, id: ThreadId) => lineTo(byId(threads), id)[0]?.id ?? id;
/** A thread, and all that it was begun from. */
const workFrom = (around: AroundProjects, id: ThreadId | null): AroundProjects["threads"] => {
  const one = around.threads.find((thread) => thread.id === id);
  return one === undefined ? [] : [one, ...workFrom(around, one.parentId ?? one.startedBy)];
};
const zonesOf = ({ environments }: AroundProjects, ref: InstanceRef) =>
  environments.find(({ name }) => refOf(ENV, name) === ref)?.zones ?? NO_ZONE;

/**
 * `ProjectStore` in memory, and what `InstanceNames` does to projects, threads and the settings of these and of all. Of a
 * transaction that fails, what it was given stays.
 */
export const projectStoreTest = (around: AroundProjects) =>
  Layer.unwrap(
    Effect.sync(() => {
      /** In the order in which they were made. */
      let projects: ReadonlyMap<ProjectId, Project> = new Map();
      let layouts: ReadonlyMap<ProjectId, Layout> = new Map();
      let ofProjects: ReadonlyMap<ProjectId, Words> = new Map();
      let ofThreads: ReadonlyMap<ThreadId, Words> = new Map();
      let declined: ReadonlyArray<{ readonly id: ProjectId; readonly ref: InstanceRef }> = [];

      /** Those that can be restored, with the number of the time at which each was deleted. */
      let aside: ReadonlyMap<ProjectId, { readonly project: Project; readonly at: number; readonly time: number }> =
        new Map();
      let removals = 0;

      const all = () => [...projects.values()];
      const asideWith = (id: ProjectId): ReadonlyArray<ProjectId> => {
        const top = aside.get(id);
        const together = [...aside.values()].filter(({ at }) => at === top?.at).map(({ project }) => project);
        return top === undefined ? [] : [id, ...insideOf<ProjectId, Project>(together, id).map((one) => one.id)];
      };
      const shownAside = () =>
        [...aside.values()]
          .filter(({ project: { parentId }, at }) => parentId === null || aside.get(parentId)?.at !== at)
          .toSorted((one, other) => other.at - one.at)
          .map(({ project: { id, name }, time }) => ({
            id,
            name,
            inside: asideWith(id).length - 1,
            at: time,
            until: time + RESTORABLE_DAYS * 24 * 60 * 60 * 1000,
          }));
      const seen = (project: Project): Project => ({
        ...project,
        environmentIds: project.environmentIds.toSorted(compare),
        equipment: plainOf(ofProjects.get(project.id) ?? NONE),
      });
      const set = (id: ProjectId, more: Partial<Project>) =>
        Effect.sync(() => {
          const one = projects.get(id);
          projects = one === undefined ? projects : new Map(projects).set(id, { ...one, ...more });
        });
      const setAll = (isIt: (one: Project) => boolean, change: (one: Project) => Partial<Project>) =>
        Effect.sync(() => {
          projects = new Map(all().map((one) => [one.id, isIt(one) ? Object.assign({}, one, change(one)) : one]));
        });
      const upFrom = (id: ProjectId) => lineTo<ProjectId, Project>(projects, id);
      const downFrom = (id: ProjectId): ReadonlyArray<ProjectId> =>
        projects.has(id) ? [id, ...insideOf<ProjectId, Project>(all(), id).map((one) => one.id)] : [];

      const wordsFor = (id: ThreadId) => plainOf(ofThreads.get(id) ?? NONE);
      /** What is said for a project, with its environments. */
      const wordsOfProject = (id: ProjectId): ReadonlyArray<EquipmentWord> =>
        [
          ...plainOf(ofProjects.get(id) ?? NONE),
          ...named(around, projects.get(id)?.environmentIds ?? []).map(({ name }): EquipmentWord => ({
            ref: refOf(ENV, name),
            isHere: true,
            by: "person",
          })),
        ].toSorted(byRef);

      /** What is attached or was brought in, with the zones that it is in: a word keeps those that it had then. */
      const kept = (ids: ReadonlyArray<ProjectId>) =>
        all()
          .filter(({ id }) => ids.includes(id))
          .flatMap(({ id, name, environmentIds }) => {
            const words = threadsOf(around, id).flatMap((thread) =>
              Array.from((ofThreads.get(thread.id) ?? NONE).values()),
            );
            return [
              ...named(around, environmentIds).map((one) => ({ what: refOf(ENV, one.name), zones: one.zones })),
              ...[...(ofProjects.get(id) ?? NONE).values()].flatMap(({ ref, isHere, zones }) =>
                isHere && zones !== null ? [{ what: ref, zones }] : [],
              ),
              ...words.flatMap(({ ref, isHere, zones }) =>
                isHere && (zones !== null || kindOf(ref) === ENV)
                  ? [{ what: ref, zones: zones ?? zonesOf(around, ref) }]
                  : [],
              ),
            ].map(({ what, zones }) => ({ name, what, zones }));
          });

      const store = Layer.succeed(ProjectStore, {
        all: Effect.sync(() => ({
          projects: [...all(), ...[...aside.values()].map(({ project }) => project)].map(seen),
          layouts: all().map(({ id }) => ({ id, layout: layouts.get(id) ?? null })),
        })),
        list: Effect.sync(() => all().map(seen)),
        whole: Effect.sync(() => all().map(seen)),
        some: (ids) =>
          Effect.sync(() =>
            all()
              .filter(({ id }) => ids.includes(id))
              .map(seen),
          ),
        get: (id) =>
          Effect.sync(() => {
            const one = projects.get(id);
            return one && seen(one);
          }),
        upFrom: (id) => Effect.sync(() => upFrom(id).map(seen)),
        branches: Effect.sync(() => all().map(({ id, parentId }) => ({ id, parentId }))),

        lockTree: Effect.void,
        add: ({ parentId, zoneId, name }, newId) =>
          Effect.map(Clock.currentTimeMillis, (now) => {
            const id = ProjectId.make(newId ?? crypto.randomUUID());
            const added: Project = {
              id,
              parentId,
              zoneId,
              name: name ?? "New project",
              isNamed: name !== undefined,
              settings: {},
              environmentIds: [],
              equipment: [],
              settled: null,
              pin: null,
              snoozedUntil: null,
              createdAt: now,
              touchedAt: now,
              reopenedAt: null,
              settlesOnlyByHand: false,
            };
            projects = new Map(projects).set(id, added);
            return id;
          }),
        setSettings: (id, settings) => set(id, { settings }),
        setParent: (id, parentId) => set(id, { parentId }),
        lift: (id) =>
          Effect.suspend(() => {
            const parentId = projects.get(id)?.parentId ?? null;
            return setAll(
              (one) => one.parentId === id,
              () => ({ parentId }),
            );
          }),
        setName: (id, name) => set(id, { ...(name !== null && { name }), isNamed: name !== null }),
        followTitle: (id) =>
          Effect.suspend(() => {
            const first = threadsOf(around, id).find(({ parentId }) => parentId === null);
            return first === undefined || projects.get(id)?.isNamed === true
              ? Effect.void
              : set(id, { name: first.title });
          }),
        setPinned: (id, isPinned) =>
          Effect.suspend(() => {
            const last = Math.max(0, ...all().map(({ pin }) => pin ?? 0));
            return set(id, { pin: isPinned ? (projects.get(id)?.pin ?? last + 1) : null });
          }),
        pinOnly: (ids) =>
          setAll(
            () => true,
            ({ id }) => ({ pin: ids.includes(id) ? ids.indexOf(id) + 1 : null }),
          ),
        settle: (id, isSettled) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) => {
            const inside = isSettled ? downFrom(id) : [];
            return setAll(
              (one) =>
                one.id === id || (inside.includes(one.id) && !threadsOf(around, one.id).some(({ isBusy }) => isBusy)),
              () => ({ settled: isSettled, ...(!isSettled && { reopenedAt: now }) }),
            );
          }),
        settledIn: (id) => Effect.sync(() => downFrom(id).filter((one) => projects.get(one)?.settled === true)),
        setSettlesOnlyByHand: (id, settlesOnlyByHand) => set(id, { settlesOnlyByHand }),
        snooze: (id, until) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) => {
            const { snoozedUntil = null, touchedAt = 0 } = projects.get(id) ?? {};
            const cameBack = snoozedUntil !== null && snoozedUntil <= now ? snoozedUntil : 0;
            return set(id, { touchedAt: Math.max(touchedAt, cameBack), snoozedUntil: until });
          }),
        comeBack: (threadId) =>
          Effect.suspend(() => {
            const projectId = around.threads.find(({ id }) => id === threadId)?.projectId;
            return setAll(
              ({ id, settled }) => id === projectId && settled === true,
              () => ({ settled: null }),
            );
          }),
        reopen: (id, { isFirst }) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) => {
            const line = upFrom(id);
            return setAll(
              (one) => line.includes(one),
              (one) => ({
                snoozedUntil: null,
                ...(isFirst && { touchedAt: now }),
                ...(one.id === id && { settled: null, ...(isFirst && { reopenedAt: now }) }),
              }),
            );
          }),
        setAside: (ids) =>
          Effect.map(Clock.currentTimeMillis, (time) => {
            const going = all().filter(({ id }) => ids.includes(id));
            const left = all().filter(({ id }) => !ids.includes(id));
            if (going.length === 0 || left.some(({ parentId }) => parentId !== null && ids.includes(parentId))) {
              return false;
            }
            removals += 1;
            aside = new Map([
              ...aside,
              ...going.map((project) => [project.id, { project, at: removals, time }] as const),
            ]);
            projects = byId(left);
            return true;
          }),
        asideWith: (id) => Effect.sync(() => asideWith(id)),
        aside: Effect.sync(shownAside),
        asideOf: (id) =>
          Effect.sync(() => {
            const projectId = around.threads.find((thread) => thread.id === id)?.projectId ?? id;
            return shownAside().find((one) => asideWith(one.id).some((own) => own === projectId));
          }),
        asideBefore: (time) =>
          Effect.sync(() =>
            shownAside()
              .filter(({ at }) => at < time)
              .map(({ id }) => id),
          ),
        restore: (id) =>
          Effect.sync(() => {
            const ids = asideWith(id);
            const back = ids.flatMap((one) => aside.get(one)?.project ?? []);
            aside = without(aside, ...ids);
            projects = byId([...all(), ...back]);
            const isGone = ({ parentId }: Project) => parentId !== null && !projects.has(parentId);
            projects = new Map(
              all().map((one) => [one.id, isGone(one) ? Object.assign({}, one, { parentId: null }) : one]),
            );
            return ids.length > 0;
          }),
        remove: (ids) =>
          Effect.suspend(() => {
            const gone = ids.filter((id) => projects.has(id) || aside.has(id));
            aside = without(aside, ...gone);
            const left = all().filter(({ id }) => !gone.includes(id));
            if (left.some(({ parentId }) => parentId !== null && gone.includes(parentId))) {
              const cause = new Error("Others are inside");
              return Effect.fail(new SqlError.SqlError({ reason: new SqlError.ConstraintError({ cause }) }));
            }
            projects = byId(left);
            layouts = without(layouts, ...gone);
            ofProjects = without(ofProjects, ...gone);
            declined = declined.filter(({ id }) => !gone.includes(id));
            around.threads = around.threads.filter(({ projectId }) => !gone.includes(projectId));
            return Effect.succeed(gone.length > 0);
          }),
        above: (ids) =>
          Effect.sync(
            () =>
              all().flatMap(({ id, parentId }) =>
                ids.includes(id) && parentId !== null && !ids.includes(parentId) ? [parentId] : [],
              )[0],
          ),
        // Credentials are none of what is here.
        forgetUsesOfOwn: () => Effect.void,

        layout: (id) => Effect.sync(() => (projects.has(id) ? { id, layout: layouts.get(id) ?? null } : undefined)),
        setLayout: (id, layout) =>
          Effect.sync(() => {
            const isThere = projects.has(id);
            layouts = isThere ? new Map(layouts).set(id, layout) : layouts;
            return isThere;
          }),

        setEnvironments: (id, environmentIds) => set(id, { environmentIds: [...new Set(environmentIds)] }),
        detach: (id, name) =>
          Effect.suspend(() => {
            const away = around.environments.find((one) => one.name === name)?.id;
            return set(id, {
              environmentIds: (projects.get(id)?.environmentIds ?? []).filter((one) => one !== away),
            });
          }),
        madeForOther: (id, environmentIds) =>
          Effect.sync(() => {
            const strange = around.sandboxes.filter((one) => one.projectId !== id);
            return named(around, environmentIds).find((one) =>
              strange.some(({ environmentId }) => environmentId === one.id),
            )?.name;
          }),
        say: (id, word, zones) =>
          Effect.sync(() => {
            ofProjects = new Map(ofProjects).set(id, withWord(ofProjects.get(id) ?? NONE, { ...word, zones }));
          }),
        broughtOften: (parentId, often) =>
          Effect.sync(() => {
            const refs = all()
              .filter((one) => one.parentId === parentId)
              .flatMap(({ id }) => {
                const words = [
                  ...plainOf(ofProjects.get(id) ?? NONE),
                  ...threadsOf(around, id).flatMap((thread) => wordsFor(thread.id)),
                ];
                return Array.from(
                  new Set(words.flatMap(({ ref, isHere, by }) => (isHere && by === "person" ? [ref] : []))),
                );
              });
            return [...Map.groupBy(refs, (ref) => ref)]
              .flatMap(([ref, times]) => (times.length >= often ? [ref] : []))
              .filter((ref) => !declined.some((one) => one.id === parentId && one.ref === ref))
              .toSorted(compare);
          }),
        decline: (id, ref) =>
          Effect.sync(() => {
            declined = projects.has(id) ? [...declined, { id, ref }] : declined;
          }),

        downFrom: (id) => Effect.sync(() => downFrom(id)),
        wordsOf: (id) =>
          Effect.sync(() =>
            workFrom(around, id)
              .filter(({ parentId }) => parentId === null)
              .map((one) => ({
                projectId: one.projectId,
                words: wordsFor(one.id),
                ofProject: wordsOfProject(one.projectId),
              })),
          ),
        wordsWithin: (id) =>
          Effect.sync(() => {
            const own = threadsOf(around, id).flatMap((thread) => wordsFor(thread.id).filter(({ isHere }) => isHere));
            const begun = threadsOf(around, id).filter(({ startedBy }) =>
              around.threads.some((one) => one.id === startedBy && one.projectId !== id),
            );
            const fromWork = begun.flatMap((thread) => {
              const line = workFrom(around, thread.id).filter(({ parentId }) => parentId === null);
              const nearest = new Map<InstanceRef, { readonly word: EquipmentWord; readonly isOwn: boolean }>();
              for (const one of line) {
                for (const word of [...wordsFor(one.id), ...wordsOfProject(one.projectId)]) {
                  if (!nearest.has(word.ref)) {
                    nearest.set(word.ref, { word, isOwn: one.id === thread.id });
                  }
                }
              }
              return [...nearest.values()].flatMap(({ word, isOwn }) =>
                word.isHere && !isOwn && kindOf(word.ref) !== ENV ? [word] : [],
              );
            });
            return [
              ...new Map([...own, ...fromWork].map((word) => [JSON.stringify([word.ref, word.by]), word])).values(),
            ].toSorted(byRef);
          }),
        sayFor: (id, word, zones) =>
          Effect.sync(() => {
            const root = rootOf(around, id);
            ofThreads = new Map(ofThreads).set(root, withWord(ofThreads.get(root) ?? NONE, { ...word, zones }));
          }),
        forgetFor: (id, ref) =>
          Effect.sync(() => {
            const root = rootOf(around, id);
            ofThreads = new Map(ofThreads).set(root, without(ofThreads.get(root) ?? NONE, ref));
          }),
        copyWords: (from, to) =>
          Effect.sync(() => {
            ofThreads = new Map(ofThreads).set(to, ofThreads.get(rootOf(around, from)) ?? NONE);
          }),
        obstacles: (ids, zoneId) =>
          Effect.sync(() =>
            obstaclesIn(kept(ids).flatMap(({ name, what, zones }) => (isIn(zones, zoneId) ? [] : [{ name, what }]))),
          ),
        sandboxes: (ids) =>
          Effect.sync(() =>
            obstaclesIn(
              around.sandboxes.flatMap(({ projectId, environmentId }) => {
                const [name, environment] = [projects.get(projectId)?.name, named(around, [environmentId])[0]];
                return ids.includes(projectId) && name !== undefined && environment !== undefined
                  ? [{ name, what: refOf(ENV, environment.name) }]
                  : [];
              }),
            ),
          ),
        enter: (ids, zoneId) =>
          setAll(
            ({ id }) => ids.includes(id),
            () => ({ zoneId }),
          ),
      });

      /** Has all that speaks of an instance speak of another one, or of none. */
      const speakOf = (from: InstanceRef, to?: InstanceRef) =>
        Effect.sync(() => {
          const moved = (words: Words): Words => {
            const word = words.get(from);
            const others = without(words, from);
            return word === undefined || to === undefined ? others : new Map(others).set(to, { ...word, ref: to });
          };
          around.settings = respoken(around.settings, from, to);
          projects = new Map(
            all().map((one) => [one.id, Object.assign({}, one, { settings: respoken(one.settings, from, to) })]),
          );
          ofProjects = new Map([...ofProjects].map(([id, words]) => [id, moved(words)]));
          ofThreads = new Map([...ofThreads].map(([id, words]) => [id, moved(words)]));
          declined = declined.flatMap((one) =>
            one.ref !== from ? [one] : to === undefined ? [] : [{ id: one.id, ref: to }],
          );
        });
      const names = Layer.succeed(InstanceNames, {
        say: (projectId, ref, level) => {
          const said = (settings: Settings) => ({ ...settings, equipment: { ...settings.equipment, [ref]: level } });
          return projectId === null
            ? Effect.sync(() => {
                around.settings = said(around.settings);
              })
            : setAll(
                ({ id }) => id === projectId,
                ({ settings }) => ({ settings: said(settings) }),
              );
        },
        forget: (ref) => speakOf(ref),
        forgetGroup: (key) =>
          Effect.sync(() => {
            around.settings = withoutLevel(around.settings, key);
            projects = new Map(
              all().map((one) => [one.id, Object.assign({}, one, { settings: withoutLevel(one.settings, key) })]),
            );
          }),
        // Somebody may have spoken of the new name before anything had it.
        rename: (from, to) => (from === to ? Effect.void : Effect.andThen(speakOf(to), speakOf(from, to))),
      });
      return Layer.merge(store, names);
    }),
  );
