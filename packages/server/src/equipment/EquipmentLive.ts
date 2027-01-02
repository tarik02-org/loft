import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import { ENV, isInstanceRef, kindOf } from "@loft/domain/Equipment";
import type { InstanceRef, EquipmentWord, Level } from "@loft/domain/Equipment";
import { NotFound, Rejected } from "@loft/domain/error";
import { levelIn, standingIn } from "@loft/domain/Instance";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Projects } from "../projects/Projects.ts";
import type { Whose } from "../projects/Projects.ts";
import { ProjectStore } from "../projects/ProjectStore.ts";
import { ProjectStoreLive } from "../projects/ProjectStoreLive.ts";
import { Equipment } from "./Equipment.ts";
import type { PlacedEquipment } from "./Equipment.ts";
import { isIn } from "@loft/domain/Zones";
import type { ThreadId } from "@loft/domain/Thread";
import { Instances } from "./Instances.ts";
import { InstanceNames } from "../catalog/InstanceNames.ts";
import { InstanceNamesLive } from "../catalog/InstanceNamesLive.ts";

/** In how many that are inside the same one people bring something in by hand before they are asked whether to keep it. */
const OFTEN = 3;

const missing = (ref: string) => new NotFound({ entity: "Equipment", id: ref });

export const makeEquipment = Effect.fn("makeEquipment")(function* () {
  const store = yield* ProjectStore;
  const instances = yield* Instances;
  const projects = yield* Projects;
  const names = yield* InstanceNames;
  const atomically = yield* makeAtomically();

  const find = Effect.fnUntraced(function* (ref: InstanceRef) {
    return (yield* instances.list).find((one) => one.ref === ref) ?? (yield* missing(ref));
  });

  const broughtBy = Effect.fnUntraced(function* (ref: InstanceRef) {
    const instance = yield* find(ref);
    const { place } = instance;
    return kindOf(ref) === ENV
      ? { environmentIds: place.row === null ? [] : [EnvironmentId.make(place.row)] }
      : { instances: [instance] };
  });

  const of = Effect.fn("Equipment.of")(function* (id: ProjectId, whose?: Whose) {
    const { view } = yield* projects.equipped(id, whose);
    return (yield* instances.provided).flatMap(({ instance, plugin }): ReadonlyArray<PlacedEquipment> => {
      const { standing, level } = standingIn(view, instance);
      return standing === "outside" ? [] : [{ instance, plugin, standing, level }];
    });
  });

  const list = instances.list;

  const atFirst = Effect.fn("Equipment.atFirst")(function* (parentId: ProjectId) {
    const { own, settings } = yield* projects.equipped(parentId);
    return (yield* instances.list).flatMap((instance) =>
      kindOf(instance.ref) === ENV &&
      !instance.isTemporary &&
      instance.place.row !== null &&
      isIn(instance.zones, own.zoneId) &&
      levelIn(settings, instance).level === "on"
        ? [EnvironmentId.make(instance.place.row)]
        : [],
    );
  });

  const bring = Effect.fn("Equipment.bring")(function* (
    id: ProjectId,
    ref: InstanceRef,
    by: EquipmentWord["by"],
    threadId?: ThreadId,
  ) {
    yield* projects.bring(id, { ...(yield* broughtBy(ref)), by, threadId });
  });

  const share = Effect.fn("Equipment.share")(function* (id: ProjectId, ref: InstanceRef, threadId: ThreadId) {
    yield* projects.share(id, threadId, yield* broughtBy(ref));
  });

  const sendAway = projects.sendAway;

  const rename = Effect.fn("Equipment.rename")(function* (ref: InstanceRef, name: string) {
    const wanted = `${kindOf(ref)}/${name.trim()}`;
    const all = yield* instances.list;
    if (isInstanceRef(wanted) && !all.some((one) => one.ref === ref) && all.some((one) => one.ref === wanted)) {
      // It has the name already: the same request came twice.
      return wanted;
    }
    const instance = yield* find(ref);
    if (wanted === ref) {
      return ref;
    }
    if (!instance.canRename || !isInstanceRef(wanted)) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: instance.canRename
          ? "A name has letters, digits, dots, dashes and underscores, and begins with a letter or a digit"
          : `${ref} gets no other name here`,
      });
    }
    if (all.some((one) => one.ref === wanted)) {
      return yield* new Rejected({ reason: { _tag: "NameTaken" }, detail: `${wanted} already exists` });
    }
    yield* Effect.andThen(instances.rename(instance, name.trim()), names.rename(ref, wanted)).pipe(
      atomically,
      orDieAway,
    );
    return wanted;
  });

  const say = Effect.fn("Equipment.say")(function* (id: ProjectId, ref: InstanceRef, level: Level) {
    yield* ask(names.say(id, ref, level));
  });

  const offer = Effect.fn("Equipment.offer")(function* (id: ProjectId) {
    const { parentId } = yield* projects.get(id);
    if (parentId === null) {
      return null;
    }
    const often = new Set(yield* ask(store.broughtOften(parentId, OFTEN)));
    if (often.size === 0) {
      return null;
    }
    const { settings } = yield* projects.equipped(id);
    const offered = (yield* of(id, "any")).find(
      ({ instance, standing }) =>
        standing === "here" &&
        !instance.isTemporary &&
        often.has(instance.ref) &&
        levelIn(settings, instance).level !== "on",
    );
    return offered?.instance.ref ?? null;
  });

  const decline = Effect.fn("Equipment.decline")(function* (id: ProjectId, ref: InstanceRef) {
    yield* projects.get(id);
    yield* ask(store.decline(id, ref));
  });

  return Equipment.of({ list, of, atFirst, bring, share, sendAway, rename, say, offer, decline });
});

export const EquipmentLive = Layer.effect(Equipment, makeEquipment()).pipe(
  Layer.provide([InstanceNamesLive, ProjectStoreLive]),
);
