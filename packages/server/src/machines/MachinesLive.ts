import { makeMoment } from "@loft/database/Moment";
import { ask, asked, makeAtomically, orDieAway } from "@loft/database/Store";
import type { Environment, EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { ENV, refOf } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { NotFound, Rejected } from "@loft/domain/error";
import type * as Machine from "@loft/domain/Machine";
import type { ShownRoom } from "@loft/domain/Room";
import { sizeOf } from "@loft/domain/Template";
import { isIn, isInNone, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import type { EnvironmentProvider, ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { Catalog } from "../catalog/Catalog.ts";
import { whyOff } from "../environments/mayBeUsed.ts";
import { closedBecause } from "../environments/door.ts";
import { unavailable } from "../environments/failures.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import type { LeftCheckout } from "../environments/LeftCheckout.ts";
import { sizeOf as sizeOfArchive } from "../environments/MachineArchive.ts";
import { isAwake, MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import type { MachineCall, MachineChange, MachineRecord } from "../environments/MachineStore.ts";
import type { MakingRoom } from "../environments/MakingRoom.ts";
import { MachineStoreLive } from "../environments/MachineStoreLive.ts";
import { Instances } from "../equipment/Instances.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { MarkStoreLive } from "../history/MarkStoreLive.ts";
import { Projects } from "../projects/Projects.ts";
import { CheckoutStore } from "../repositories/CheckoutStore.ts";
import type { PlacedCheckout } from "../repositories/CheckoutStore.ts";
import { CheckoutStoreLive } from "../repositories/CheckoutStoreLive.ts";
import { AskedBy } from "./AskedBy.ts";
import { isMade, makeMachineHolds } from "./machineHolds.ts";
import { makeMachineKeeper } from "./machineKeeper.ts";
import { makeMachineLimits } from "./machineLimits.ts";
import { Machines } from "./Machines.ts";
import { AFRESH } from "./machineSteps.ts";
import { makeMachineQueue } from "./machineQueue.ts";
import type { StillWaits } from "./machineQueue.ts";
import { isTooMuch, makeRenewing } from "./renewing.ts";
import { makeResizing } from "./resizing.ts";
import { makeRestOnSettle } from "./restOnSettle.ts";
import { restOf } from "./retention.ts";
import { checkRoom } from "./room.ts";
import { MachineTemplates } from "./MachineTemplates.ts";

/** What an environment is, in a word to agents. */
const ABOUT = {
  Ssh: "a server of the person's",
  Local: "the server that Loft itself runs on",
  Made: "made by Loft from a template",
  Computer: "the person's own computer, on which they choose the folders that agents may work in",
} as const;

/** The same for people. */
const shownAs = (target: Environment["target"]): string => {
  switch (target._tag) {
    case "Ssh":
      return target.host;
    case "Local":
      return "Loft's server";
    case "Made":
      return "Sandbox";
    case "Computer":
      return "Loft Link";
  }
};

const TOLD_LATER =
  "You are told here as soon as you can have it, and woken for that. So don't try again and set no timer: go on with something else, or end your turn";

/** Its days in the archive may be over long since, and it would be deleted at once. */
const released = (state: MachineRecord["state"]) => ({
  kept: false,
  ...(state === "archived" || state === "lost" ? { since: "now" as const } : {}),
});
const CHANGED_AGAIN = "Its template changed again, and it would have to be made anew for that";
const WOKEN = "It was woken before its turn came";

const gone = (id: string) => new NotFound({ entity: "Environment", id });

/** Its state for people, to whom one is on its way for as long as `state` is not what is wanted. */
const shownState = ({ state, wanted, leaving }: MachineRecord): Machine.MachineState => {
  if (leaving === null || state !== wanted) {
    return state;
  }
  if (leaving === "destroying") {
    return "archived";
  }
  return state === "hot" ? "cold" : "hot";
};

/** What was only there in its checkouts as it was put to sleep, of all that are known to be there. */
const unsavedIn = (
  looked: ReadonlyArray<LeftCheckout>,
  known: ReadonlyArray<Pick<PlacedCheckout, "path">>,
): ReadonlyArray<Machine.UnsavedWork> => [
  ...looked.flatMap(({ path, hasChanges, commits, hasNoRemote }) =>
    hasChanges || commits.length > 0 || hasNoRemote
      ? [{ path, hasChanges, unpushed: commits.length, ...(hasNoRemote ? { hasNoRemote } : {}) }]
      : [],
  ),
  ...Array.from(new Set(known.map(({ path }) => path)))
    .filter((path) => !looked.some((one) => one.path === path))
    .map((path) => ({ path, hasChanges: false, unpushed: null })),
];

const shownRoom = ({ since, until, archived, bytes, stuck }: MakingRoom): ShownRoom => ({
  since,
  until,
  archived,
  bytes,
  stuck:
    stuck === null
      ? null
      : {
          why: stuck.why,
          detail: stuck.detail,
          ...(stuck.unsaved === undefined ? {} : { unsaved: stuck.unsaved }),
        },
});

export const makeMachines = Effect.fn("makeMachines")(function* () {
  const store = yield* MachineStore;
  const atomically = yield* makeAtomically;
  const catalog = yield* Catalog;
  const providers = yield* EnvironmentProviders;
  const records = yield* MachineRecords;
  const templates = yield* MachineTemplates;
  const projects = yield* Projects;
  const random = yield* SecureRandom.SecureRandom;
  const marks = yield* MarkStore;
  const checkouts = yield* CheckoutStore;

  yield* (yield* Instances).register({
    list: Effect.gen(function* () {
      const kept = new Set((yield* records.alive).filter((record) => record.kept).map(({ id }) => id));
      return (yield* catalog.environments).map(({ id, name, target, zones, isTurnedOff }): Instance => ({
        ref: refOf(ENV, name),
        kindName: "Environment",
        about: ABOUT[target._tag],
        shownAs: shownAs(target),
        zones,
        problem: isTurnedOff === true ? whyOff({ target }) : null,
        usual: null,
        place: { page: "environments", row: id },
        canBeMain: true,
        canRename: false,
        isTemporary: target._tag === "Made" && !kept.has(id),
      }));
    }),
  });

  const limits = yield* makeMachineLimits();
  const holds = yield* makeMachineHolds();
  const keeper = yield* makeMachineKeeper(holds, limits);

  /** For a person, or an agent: that it is away is nothing they did wrong. */
  const providerOf = ({ provider }: Pick<MachineRecord["spec"], "provider">) =>
    Effect.mapError(providers.get(provider), ({ detail }) => new Rejected({ reason: "Unavailable", detail }));
  /** What agents were refused that this server knows to wait, so that not each use of a machine asks for it. */
  const waiting = new Map((yield* orDieAway(asked(store.waits))).map((one) => [one.threadId, one.environmentId]));
  /** Why it is refused. An agent is told that it hears once it can have it after all, if that comes by itself. */
  const refusedBecause = Effect.fnUntraced(function* (
    { reason, detail }: Pick<Rejected | ProviderError, "reason" | "detail">,
    { spec, projectId }: Pick<MachineRecord, "projectId"> & { readonly spec: Pick<MachineRecord["spec"], "provider"> },
    environmentId: EnvironmentId | null,
  ) {
    const asker = yield* AskedBy;
    const { provider } = spec;
    const isAway = (yield* providers.all).some(({ id, away }) => id === provider && away !== undefined);
    if (asker === undefined || (reason !== "InUse" && !isAway)) {
      return detail;
    }
    const { threadId } = asker;
    const ceiling = yield* ask(marks.of(asker));
    yield* orDieAway(asked(store.wait({ threadId, environmentId, projectId, provider, ceiling })));
    waiting.set(threadId, environmentId);
    return `${detail}. ${TOLD_LATER}`;
  });
  const hasIt = Effect.fnUntraced(function* (environmentId: EnvironmentId | null) {
    const { threadId } = (yield* AskedBy) ?? {};
    if (threadId !== undefined && waiting.get(threadId) === environmentId) {
      yield* orDieAway(asked(store.endWait(threadId)));
      waiting.delete(threadId);
    }
  });
  const refuse = (
    environment: Environment,
    record: MachineRecord,
    reason: EnvironmentUnavailable["reason"],
    error: Rejected | ProviderError,
  ) =>
    // One that never was there is given up, and another one asked for.
    Effect.flatMap(refusedBecause(error, record, record.state === "requested" ? null : record.id), (detail) =>
      Effect.fail(unavailable(environment, reason, detail, error)),
    );
  const makerOf = (environment: Environment, record: MachineRecord) =>
    Effect.catchTag(providers.get(record.spec.provider), "ProviderError", (error) =>
      refuse(environment, record, "Unreachable", error),
    );
  const find = Effect.fnUntraced(function* (id: EnvironmentId) {
    const record = yield* records.get(id);
    return record === undefined || record.state === "deleted" || record.wanted === "deleted" ? yield* gone(id) : record;
  });

  /** Has it awake again, or for the first time. */
  const wake = Effect.fnUntraced(function* (
    record: MachineRecord,
    more: Pick<MachineChange, "kept" | "heldUntil" | "since"> = {},
  ) {
    yield* providerOf(record.spec);
    yield* Effect.gen(function* () {
      // One that did not start is not counted among those that are awake.
      if (record.wanted !== "hot" || record.problem !== null) {
        yield* limits.checkLimit((yield* limits.settingsOf(record)).atOnce, record.id);
      }
      yield* records.change(record.id, ({ wanted, renewing, problem, queued }) => {
        if (wanted === "deleted") {
          return undefined;
        }
        // It is there soon, as its template says by now. Where that does not go, it stays what it was.
        return renewing !== null && problem === null
          ? { ...more, renewing: { ...renewing, wakes: true } }
          : {
              ...more,
              ...AFRESH,
              wanted: "hot",
              renewing: null,
              lastActiveAt: "now",
              // Somebody needs it, which nobody knew who asked for that.
              queued: queued === null || queued.refused !== null ? null : { ...queued, refused: WOKEN },
            };
      });
    }).pipe(atomically, orDieAway);
    // Heard of before it was stored, it would not be seen.
    yield* records.changed(record.id);
    yield* keeper.stir;
  });

  const resizing = yield* makeResizing(keeper);
  const renewing = yield* makeRenewing(keeper, resizing);

  const update = Effect.fn("Machines.update")(function* (
    id: EnvironmentId,
    { wanted, kept, heldUntil }: Machine.UpdateMachine,
    isStill: StillWaits = () => true,
  ) {
    const record = yield* find(id);
    if (kept === false && record.projectId === null) {
      return yield* new Rejected({ reason: "Invalid", detail: `${record.name} has no project that it could go with` });
    }
    const provider = wanted === undefined ? undefined : yield* providerOf(record.spec);
    const said = {
      ...(kept === undefined ? {} : kept ? { kept } : released(record.state)),
      ...(heldUntil === undefined ? {} : { heldUntil }),
    };
    // All of it or nothing: whoever is refused one thing has changed none.
    if (wanted === "hot") {
      yield* wake(record, said);
    } else if (provider === undefined) {
      yield* records.change(id, () => said);
    } else {
      const could = yield* records.change(id, (now) =>
        isStill(now) && (now.state === "hot" || now.state === "cold") && now.wanted !== "deleted"
          ? {
              ...said,
              ...AFRESH,
              wanted: wanted === "cold" ? restOf(provider.can) : "archived",
              heldUntil: null,
              renewing: null,
              queued: null,
            }
          : undefined,
      );
      if (!could) {
        return yield* new Rejected({ reason: "Invalid", detail: `${record.name} isn't awake` });
      }
      yield* keeper.stir;
    }
    return undefined;
  });
  const renew = Effect.fn("Machines.renew")(function* (
    id: EnvironmentId,
    change: Machine.RenewMachine,
    isStill?: StillWaits,
  ) {
    const record = yield* find(id);
    const { target } = yield* Effect.orDie(catalog.environment(id));
    const template = target._tag === "Made" ? yield* templates.get(target.templateId) : yield* gone(id);
    return yield* renewing(record, template, change, isStill);
  });
  const remove = Effect.fn("Machines.remove")(function* (id: EnvironmentId, isStill: StillWaits = () => true) {
    yield* find(id);
    yield* records.change(id, (now) => (isStill(now) ? { ...AFRESH, wanted: "deleted", queued: null } : undefined));
    yield* keeper.stir;
  });
  const queue = yield* makeMachineQueue(
    Effect.fnUntraced(function* (id, { to, may = "restart" }, stillWaits) {
      switch (to) {
        case "cold":
          return (yield* find(id)).state === "archived" ? undefined : yield* update(id, { wanted: to }, stillWaits);
        case "archived": {
          // It may have come there by itself, or already be on its way to make room.
          const one = yield* find(id);
          return one.state === "archived" || (one.wanted === "archived" && one.problem === null)
            ? undefined
            : yield* update(id, { wanted: to }, stillWaits);
        }
        case "deleted":
          return yield* remove(id, stillWaits);
        case "renewed":
          return isTooMuch(yield* renew(id, { may }, stillWaits), may)
            ? yield* new Rejected({ reason: "Invalid", detail: CHANGED_AGAIN })
            : undefined;
      }
    }),
    keeper.queuePace,
  );

  const create = Effect.fn("Machines.create")(function* (
    { templateId, projectId, threadId }: Machine.NewMachine,
    by?: MachineCall,
    newId?: string,
  ) {
    const id = yield* Effect.gen(function* () {
      const mine = by === undefined ? undefined : yield* store.madeBy(by);
      if (mine !== undefined) {
        return mine;
      }
      const template = yield* templates.get(templateId);
      const { name, zones: open, id: _id, growsTo: _growsTo, follows: _follows, ...spec } = template;
      yield* checkRoom(yield* providerOf(spec), sizeOf(spec));
      // What it comes to know there must not reach the other zones of the template.
      const own = projectId === null ? undefined : (yield* projects.get(projectId)).zoneId;
      const zones = own === undefined ? open : isIn(open, own) ? onlyIn(own) : NO_ZONE;
      if (isInNone(zones)) {
        return yield* new Rejected({ reason: "OutsideZone", detail: `${name} isn't available in this zone` });
      }
      yield* limits.checkLimit((yield* limits.settingsOf({ projectId, zones, spec })).atOnce);
      const created = yield* Effect.suspend(() =>
        Effect.flatMap(random.uuidV4(), (uuid) =>
          catalog.createEnvironment(
            {
              name: `${name}-${uuid.slice(0, 4)}`,
              target: { _tag: "Made", templateId },
              zones,
            },
            newId,
          ),
        ),
      ).pipe(Effect.retry({ times: 5, while: (error) => error._tag === "Rejected" && error.reason === "NameTaken" }));
      yield* store.add({ id: created.id, spec, projectId, kept: projectId === null, by });
      if (projectId !== null) {
        yield* projects.bring(projectId, {
          environmentIds: [created.id],
          by: by === undefined ? "person" : "agent",
          threadId: by?.threadId ?? threadId,
        });
      }
      return created.id;
    }).pipe(atomically, orDieAway);
    yield* records.changed(id);
    yield* keeper.stir;
    return yield* Effect.orDie(catalog.environment(id));
  });

  return Machines.of({
    providers: Effect.gen(function* () {
      const alive = yield* records.alive;
      const rooms = yield* ask(store.rooms);
      const shown =
        (isOff: boolean) =>
        ({ id, name, can, most, gives, copies = "always" }: EnvironmentProvider): Machine.ShownProvider => {
          const { problem, since } = keeper.standingOf(id);
          const made = alive.filter(({ spec }) => spec.provider === id).length;
          const room = rooms.find((one) => one.provider === id);
          return {
            id,
            name,
            ...(isOff ? { isOff } : {}),
            can,
            ...(most === undefined ? {} : { most }),
            gives,
            copies,
            made,
            problem,
            since,
            ...(room === undefined ? {} : { room: shownRoom(room) }),
          };
        };
      return [...(yield* providers.all).map(shown(false)), ...(yield* providers.off).map(shown(true))];
    }),
    create: (input, by, newId) =>
      create(input, by, newId).pipe(
        Effect.tap(hasIt(null)),
        Effect.catchTag("Rejected", (error) =>
          Effect.gen(function* () {
            const spec = yield* templates.get(input.templateId);
            const detail = yield* refusedBecause(error, { spec, projectId: input.projectId }, null);
            return yield* new Rejected({ reason: error.reason, detail });
          }),
        ),
      ),
    list: Effect.gen(function* () {
      const all = yield* providers.all;
      const off = new Set((yield* providers.off).map(({ id }) => id));
      const alive = yield* records.alive;
      const looked = alive.filter((record) => record.state !== "hot" && record.checkouts !== null).map(({ id }) => id);
      const places = Map.groupBy(yield* ask(checkouts.at(looked)), ({ environmentId }) => environmentId);
      const list = Effect.forEach(
        alive,
        Effect.fnUntraced(function* (record) {
          const { id: environmentId, spec, projectId, kept, state, wanted, problem, heldUntil, archive } = record;
          const takes = record.ref === null ? undefined : keeper.takenBy(environmentId);
          const { can, away } = all.find(({ id }) => id === spec.provider) ?? {};
          return {
            environmentId,
            spec,
            ...(record.fromTemplate === null ? {} : { fromTemplate: record.fromTemplate }),
            ...(record.renewing === null ? {} : { isRenewing: true as const }),
            projectId,
            kept,
            state: shownState(record),
            wanted,
            isAway: can === undefined || away !== undefined,
            ...(away === undefined ? {} : { whyAway: away }),
            ...(off.has(spec.provider) ? { isOff: true as const } : {}),
            problem,
            heldUntil,
            keepsPrograms: state === "cold" ? record.keepsPrograms : (can?.suspend ?? false),
            archive: archive === null ? null : { at: archive.at, size: sizeOfArchive(archive) },
            ...(state === "archived" && record.archivedEarly ? { isEarly: true as const } : {}),
            next: yield* limits.nextFor(record),
            ...(record.queued === null ? {} : { queued: { to: record.queued.to, refused: record.queued.refused } }),
            ...(record.checkouts === null || state === "hot"
              ? {}
              : { unsaved: unsavedIn(record.checkouts, places.get(environmentId) ?? []) }),
            ...(takes === undefined ? {} : { takes }),
          };
        }),
      );
      // Most are of a few projects, and the settings of each are asked for once.
      return yield* makeMoment().within(list);
    }),
    use: Effect.fn("Machines.use")(function* (environment) {
      if (!isMade(environment)) {
        return;
      }
      const { id } = environment;
      if (!(yield* holds.touchAwake(id))) {
        const record = yield* records.get(id);
        const closed = closedBecause(environment, record);
        if (record === undefined || closed?.reason === "Gone") {
          return yield* closed ?? Effect.void;
        }
        yield* makerOf(environment, record);
        yield* Effect.catchTag(wake(record), "Rejected", (error) => refuse(environment, record, "Asleep", error));
      }
      const waited = yield* records.get(id);
      if (waited === undefined) {
        return;
      }
      const present = makerOf(environment, waited);
      const provider = yield* present;
      const settled = records.until(
        id,
        (record) =>
          record === undefined ||
          isAwake(record) ||
          record.problem !== null ||
          (record.wanted !== "hot" && record.renewing === null),
      );
      const latest = yield* Effect.raceFirst(
        settled,
        // While it is away nobody can say how long that takes.
        Effect.andThen(providers.gone(provider), Effect.andThen(present, records.get(id))),
      );
      const closed = closedBecause(environment, latest);
      if (closed !== undefined || latest === undefined) {
        return yield* closed ?? Effect.void;
      }
      const { longestRunHours } = yield* limits.settingsOf(latest);
      yield* holds.hold(id, Duration.hours(longestRunHours));
      yield* hasIt(id);
    }),
    mayBeReached: Effect.fn("Machines.mayBeReached")(function* (environment) {
      const record = isMade(environment) ? yield* records.get(environment.id) : undefined;
      yield* record === undefined ? Effect.void : makerOf(environment, record);
    }),
    gives: Effect.fn("Machines.gives")(function* ({ id, target }) {
      switch (target._tag) {
        case "Local":
        case "Ssh":
          return ["agent", "environment"];
        case "Computer":
          return ["environment"];
        case "Made": {
          const record = yield* records.get(id);
          const provider = (yield* providers.all).find((one) => one.id === record?.spec.provider);
          // The way for keys is Loft's own: over the daemon, whoever made the machine.
          return provider === undefined ? [] : ["agent", ...provider.gives];
        }
      }
    }),
    copies: Effect.fn("Machines.copies")(function* ({ id, target, copies = "bySize" }) {
      if (target._tag !== "Made") {
        return copies;
      }
      const spec = (yield* records.get(id))?.spec;
      return (
        spec?.copies ?? (yield* providers.all).find((provider) => provider.id === spec?.provider)?.copies ?? "always"
      );
    }),
    ...(yield* makeRestOnSettle(holds, keeper)),
    watch: Effect.fn("Machines.watch")(function* (environment, projectId) {
      const record = isMade(environment) ? yield* records.get(environment.id) : undefined;
      if (record !== undefined) {
        const { longestRunHours } = yield* limits.settingsOf(record);
        yield* holds.hold(environment.id, Duration.hours(longestRunHours), projectId);
      }
    }),
    touch: holds.touch,
    slept: (environment) =>
      isMade(environment)
        ? Effect.asVoid(records.until(environment.id, (record) => record === undefined || !isAwake(record)))
        : Effect.never,
    rested: (environment) =>
      isMade(environment)
        ? Effect.map(
            records.until(
              environment.id,
              (record) =>
                closedBecause(environment, record) === undefined ||
                closedBecause(environment, record)?.reason === "Gone" ||
                (record?.state !== "hot" && record?.keepsPrograms !== true),
            ),
            (record) => record !== undefined && isAwake(record),
          )
        : Effect.succeed(true),
    update: (id, change) => update(id, change),
    resize: Effect.fn("Machines.resize")(function* (id, change) {
      const record = yield* find(id);
      return yield* resizing(record, yield* providerOf(record.spec), change);
    }),
    renew: (id, change) => renew(id, change),
    remove: (id) => remove(id),
    changeMany: Effect.fn("Machines.changeMany")(function* ({ environmentIds, to, may, newId }) {
      const at = yield* Clock.currentTimeMillis;
      const change = ({ projectId, state, wanted, askedBy }: MachineRecord): MachineChange | undefined => {
        // Somebody may have woken it since the same request came first, and this would delete what is new in it.
        if (wanted === "deleted" || (newId !== undefined && askedBy === newId)) {
          return undefined;
        }
        const by = newId === undefined ? {} : { askedBy: newId };
        switch (to) {
          case "kept":
            return { ...by, kept: true };
          case "released":
            return projectId === null ? undefined : { ...by, ...released(state) };
          case "cold":
          case "archived":
          case "deleted":
          case "renewed":
            return { ...by, queued: { to, ...(may === undefined ? {} : { may }), at, refused: null } };
        }
      };
      yield* Effect.forEach(environmentIds, (id) => records.change(id, change), { discard: true });
      yield* queue.stir;
    }),
    stopMany: Effect.fn("Machines.stopMany")((ids) =>
      Effect.forEach(
        ids,
        (id) => records.change(id, ({ queued }) => (queued === null ? undefined : { queued: null })),
        {
          discard: true,
        },
      ),
    ),
    isDeleted: (projectId, name) => orDieAway(asked(store.hadDeleted(projectId, name))),
    needsNone: Effect.fnUntraced(function* (id) {
      waiting.delete(id);
      yield* orDieAway(asked(store.endWait(id)));
    }),
    look: Effect.andThen(keeper.look, queue.stir),
  });
});

export const MachinesLive = Layer.effect(Machines, makeMachines()).pipe(
  Layer.provide(Layer.mergeAll(MachineStoreLive, CheckoutStoreLive, MarkStoreLive)),
);
