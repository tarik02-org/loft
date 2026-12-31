import type { CallId } from "@loft/domain/CallId";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AutomationId } from "../Automation.ts";
import type { Run } from "../Automation.ts";
import { AutomationStore } from "./AutomationStore.ts";
import type { StoredAutomation, StoredRun } from "./AutomationStore.ts";

interface Row extends Omit<StoredAutomation, "lastRun" | "hasSecret"> {
  readonly callId: CallId | null;
  readonly secret: Uint8Array | null;
  readonly changedAt: number | null;
}

const RUNS_SHOWN = 50;
const MONTH = Duration.toMillis("30 days");
const HOUR = Duration.toMillis("1 hour");

/**
 * `AutomationStore` in memory. All rows are of this version, and nobody else writes them: what the database makes of
 * others, and of two who come at once, is only in `automationStoreLive.test.ts`.
 */
export const AutomationStoreTest = Layer.sync(AutomationStore, () => {
  const rows = new Map<AutomationId, Row>();
  let runs: ReadonlyArray<StoredRun> = [];
  const things = new Map<AutomationId, Map<string, boolean>>();

  // The last one that was added comes first of those of one moment.
  const runsOf = (id: AutomationId): ReadonlyArray<Run> =>
    runs
      .filter(({ automationId }) => automationId === id)
      .toReversed()
      .toSorted((one, other) => other.at - one.at)
      .map(({ automationId: _automationId, key: _key, ...run }) => run);
  const shown = ({ callId: _callId, changedAt: _changedAt, secret, ...row }: Row): StoredAutomation => ({
    ...row,
    nextAt: row.isOn ? row.nextAt : null,
    hasSecret: secret !== null,
    lastRun: runsOf(row.id)[0] ?? null,
  });
  const change = (id: AutomationId, changed: (row: Row) => Partial<Row>) =>
    Effect.sync(() => {
      const row = rows.get(id);
      if (row !== undefined) {
        rows.set(id, { ...row, ...changed(row) });
      }
    });
  const found = (isIt: (row: Row) => boolean) => {
    const row = [...rows.values()].find(isIt);
    return row === undefined ? undefined : shown(row);
  };
  const all = () =>
    [...rows.values()]
      .toSorted((one, other) => other.createdAt - one.createdAt || one.id.localeCompare(other.id))
      .map(shown);
  const timesAfter = (time: number) =>
    [...rows.values()].flatMap(({ isOn, nextAt }) => (isOn && nextAt !== null && nextAt > time ? [nextAt] : []));

  return AutomationStore.of({
    all: Effect.sync(() => ({
      automations: all(),
      runs: runs.toReversed().toSorted((one, other) => other.at - one.at),
    })),
    list: Effect.sync(all),
    get: (id) => Effect.sync(() => found((row) => row.id === id)),
    withKey: (hookKey) => Effect.sync(() => found((row) => row.hookKey === hookKey)),
    madeIn: ({ threadId, callId }) =>
      Effect.sync(() => found((row) => row.madeBy === threadId && row.callId === callId)?.id),
    askedFor: (which) =>
      Effect.sync(() => {
        const began = "id" in which ? undefined : runs.find(({ threadId }) => threadId === which.began);
        const id = "id" in which ? which.id : began?.automationId;
        const row = [...rows.values()].find((one) => one.id === id);
        if (row === undefined || (began !== undefined && row.destination._tag === "Thread")) {
          return undefined;
        }
        const { madeBy, callId, changedAt, createdAt } = row;
        return {
          saidAt: changedAt ?? createdAt,
          madeIn: callId === null ? null : madeBy === null ? undefined : { threadId: madeBy, callId },
        };
      }),
    due: (now) =>
      Effect.sync(() =>
        all()
          .flatMap(({ id, nextAt }) => (nextAt !== null && nextAt <= now ? [{ id, nextAt }] : []))
          .toSorted((one, other) => one.nextAt - other.nextAt)
          .map(({ id }) => id),
      ),
    nextAfter: (time) => Effect.sync(() => timesAfter(time).toSorted((one, other) => one - other)[0]),

    lock: () => Effect.void,
    lockFree: (id) => Effect.sync(() => rows.has(id)),
    add: (automation, by, newId) =>
      Effect.map(Clock.currentTimeMillis, (createdAt) => {
        const id = AutomationId.make(newId ?? crypto.randomUUID());
        rows.set(id, {
          ...automation,
          id,
          madeBy: by?.threadId ?? null,
          callId: by?.callId ?? null,
          hookKey: crypto.randomUUID(),
          secret: null,
          problem: null,
          refused: null,
          missed: null,
          createdAt,
          changedAt: null,
        });
        return id;
      }),
    change: (id, automation) =>
      Effect.flatMap(Clock.currentTimeMillis, (changedAt) => change(id, () => ({ ...automation, changedAt }))),
    turn: (id, isOn, nextAt) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        change(id, ({ changedAt }) => ({ isOn, nextAt, missed: null, changedAt: isOn ? now : changedAt })),
      ),
    setNext: (id, nextAt) => change(id, () => ({ nextAt })),
    miss: (id, at, count) =>
      change(id, ({ missed }) => ({ missed: { count: (missed?.count ?? 0) + count, since: missed?.since ?? at } })),
    missed: Effect.sync(() => [...rows.values()].flatMap(({ id, missed }) => (missed === null ? [] : [id]))),
    forgetMissed: (id) => change(id, () => ({ missed: null })),
    remove: (id) =>
      Effect.sync(() => {
        rows.delete(id);
        things.delete(id);
        runs = runs.filter(({ automationId }) => automationId !== id);
      }),
    secret: (id) => Effect.sync(() => rows.get(id)?.secret ?? null),
    sealed: Effect.sync(() =>
      [...rows.values()].flatMap(({ id, secret }) => (secret === null ? [] : [{ name: id, sealed: secret }])),
    ),
    setSecret: (id, secret) => change(id, () => ({ secret })),

    things: (id) => Effect.sync(() => new Map(things.get(id))),
    noteLook: (id, { there, missing, gone }) =>
      Effect.sync(() => {
        const known = new Map(things.get(id));
        for (const thing of there) {
          known.set(thing, false);
        }
        for (const thing of missing.filter((one) => known.has(one))) {
          known.set(thing, true);
        }
        for (const thing of gone) {
          known.delete(thing);
        }
        things.set(id, known);
      }),
    beginLooking: (id, there) =>
      Effect.andThen(
        Effect.sync(() => things.set(id, new Map(there.map((thing) => [thing, false])))),
        change(id, () => ({ problem: null })),
      ),
    setProblem: (id, problem) => change(id, () => ({ problem })),

    follow: (threadIds, projectId) =>
      Effect.sync(() => {
        for (const [id, row] of rows) {
          if (row.destination._tag === "Thread" && threadIds.includes(row.destination.threadId)) {
            rows.set(id, { ...row, projectId });
          }
        }
      }),

    addRefused: (id, { unproven, tooMany, at }) =>
      change(id, ({ refused }) => ({
        refused: { unproven: (refused?.unproven ?? 0) + unproven, tooMany: (refused?.tooMany ?? 0) + tooMany, at },
      })),
    forgetRefused: (id) => change(id, () => ({ refused: null })),
    countIn: (ids) =>
      Effect.sync(() =>
        ids.flatMap((projectId) => {
          const count = [...rows.values()].filter((row) => row.projectId === projectId).length;
          return count === 0 ? [] : [{ projectId, count }];
        }),
      ),

    runs: (id) => Effect.sync(() => runsOf(id).slice(0, RUNS_SHOWN)),
    run: (id, key) =>
      Effect.sync(() => {
        const run = runs.find((one) => one.automationId === id && one.key === key);
        return run === undefined ? undefined : runsOf(id).find((one) => one.id === run.id);
      }),
    addRun: (automationId, key, run) =>
      Effect.map(Clock.currentTimeMillis, (at) => {
        const isNew = !runs.some((one) => one.automationId === automationId && one.key === key);
        const [threadId, detail] = run.state === "Started" ? [run.threadId, null] : [null, run.detail];
        runs = [
          ...runs,
          ...(isNew ? [{ automationId, key, id: crypto.randomUUID(), at, state: run.state, threadId, detail }] : []),
        ].filter((one) => one.automationId !== automationId || one.at >= at - MONTH);
        return isNew;
      }),
    countLately: (id, keyStart) =>
      Effect.map(
        Clock.currentTimeMillis,
        (now) =>
          runs.filter((one) => one.automationId === id && one.key.startsWith(keyStart) && one.at > now - HOUR).length,
      ),
  });
});
