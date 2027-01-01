import type { EnvironmentId } from "@loft/domain/Environment";
import { Rejected } from "@loft/domain/error";
import * as Settings from "@loft/domain/Settings";
import { isIn, NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import type { MachineRecord, MachineWait } from "../environments/MachineStore.ts";
import { Projects } from "../projects/Projects.ts";
import { AskedBy } from "./AskedBy.ts";
import { nextOf } from "./retention.ts";

/** What settings say of machines: how long each stays as it is, and how many may be awake. */
export const makeMachineLimits = Effect.fn("makeMachineLimits")(function* () {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  const providers = yield* EnvironmentProviders;
  const records = yield* MachineRecords;
  const store = yield* MachineStore;

  const settingsOf = Effect.fnUntraced(function* ({
    projectId,
    zones,
    spec,
  }: Pick<MachineRecord, "projectId" | "zones"> & { readonly spec: Pick<MachineRecord["spec"], "retention"> }) {
    const own =
      projectId === null
        ? undefined
        : yield* projects.settingsIn(projectId).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
    if (own !== undefined) {
      return Settings.machineSettings(own, spec.retention);
    }
    const { settings: shared, presets } = yield* catalog.defaults;
    const [zone] =
      zones._tag === "Only" && zones.zoneIds.length === 1
        ? (yield* catalog.zones).filter(({ id }) => isIn(zones, id))
        : [];
    return Settings.machineSettings(Settings.resolve(Settings.layersOf(shared, zone, [], presets)), spec.retention);
  });

  /**
   * Says what becomes of a machine by itself, by what is known of it now and what settings say of it. Nothing while its
   * provider is away: that time does not count.
   */
  const nextBy = Effect.fnUntraced(function* (record: MachineRecord) {
    const provider = yield* Effect.option(providers.get(record.spec.provider, { wait: false }));
    const settings = yield* settingsOf(record);
    return (latest: MachineRecord) => (provider._tag === "None" ? null : nextOf(latest, settings, provider.value.can));
  });
  const nextFor = (record: MachineRecord) => Effect.map(nextBy(record), (next) => next(record));

  /** Nobody could put one to sleep whose provider is away. */
  const present = Effect.map(
    providers.all,
    (all) => new Set(all.flatMap(({ id, away }) => (away === undefined ? [id] : []))),
  );
  const awakeNow = Effect.gen(function* () {
    const there = yield* present;
    return (yield* records.alive).filter(
      ({ wanted, problem, spec }) => wanted === "hot" && problem === null && there.has(spec.provider),
    );
  });
  /**
   * The agents for whom there is a machine now, of those that were refused one: who was refused first comes first, and
   * keeps its place from others until it has come for it.
   */
  const turns = Effect.gen(function* () {
    const [there, awake] = [yield* present, yield* awakeNow];
    const found: Array<MachineWait & { readonly needsPlace: boolean }> = [];
    let given = 0;
    for (const wait of (yield* store.waits).filter(({ provider }) => there.has(provider))) {
      const { environmentId, projectId } = wait;
      const record = environmentId === null ? undefined : yield* records.get(environmentId);
      const { atOnce } = yield* settingsOf(record ?? { projectId, zones: NO_ZONE, spec: { retention: {} } });
      const needsPlace = !awake.some(({ id }) => id === environmentId);
      if (!needsPlace || awake.length + given < atOnce) {
        given += needsPlace ? 1 : 0;
        found.push({ ...wait, needsPlace });
      }
    }
    return found;
  });

  /** Refuses one more that is awake than the settings let there be. Within a transaction, until whose end nobody else counts. */
  const checkLimit = Effect.fnUntraced(function* (atOnce: number, id?: EnvironmentId) {
    yield* store.lockCount;
    const others = (yield* awakeNow).filter((other) => other.id !== id);
    if (others.length >= atOnce) {
      return yield* new Rejected({
        reason: { _tag: "InUse" },
        detail: `${others.length === 1 ? "One sandbox is" : `${others.length} sandboxes are`} awake, and the limit is ${atOnce}: ${others.map(({ name }) => name).join(", ")}. One goes to sleep automatically when nothing runs there for a while`,
      });
    }

    const asker = yield* AskedBy;
    // A person need not wait behind agents.
    const line = asker === undefined ? [] : yield* turns;
    const own = line.findIndex(
      ({ threadId, callId }) => threadId === asker?.threadId && (callId === undefined || callId === asker.callId),
    );
    const ahead = line.slice(0, own === -1 ? line.length : own).filter(({ needsPlace }) => needsPlace);
    if (others.length + ahead.length >= atOnce) {
      return yield* new Rejected({
        reason: { _tag: "InUse" },
        detail: `The limit is ${atOnce} sandboxes awake at once, and other agents were refused one before you: the next free places are theirs`,
      });
    }
    return undefined;
  });

  return { settingsOf, nextBy, nextFor, turns, checkLimit };
});
export type MachineLimits = Effect.Success<ReturnType<typeof makeMachineLimits>>;
