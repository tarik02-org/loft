import type { EntityScope } from "@loft/domain/EntityScope";
import { refOf, SKILL } from "@loft/domain/Equipment";
import { Rejected } from "@loft/domain/error";
import type { NotFound } from "@loft/domain/error";
import * as Skill from "@loft/domain/Skill";
import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import { InstanceNames } from "../catalog/InstanceNames.ts";
import type { Found } from "./folders.ts";
import type { SkillOffers } from "./skillOffers.ts";
import { SkillStore } from "./SkillStore.ts";

const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });
const changed = (name: string) => invalid(`${name} was changed in the meantime. Check again.`);

/** Empty for one that is in no group. */
const keyOf = (source: Skill.SkillSource): string => Skill.groupFrom(source)?.key ?? "";

interface Choosing {
  readonly offers: SkillOffers;
  readonly add: (
    name: Skill.SkillName,
    source: Skill.SkillSource,
    found: Found,
    scope: EntityScope,
    newId?: string,
  ) => Effect.Effect<void, Rejected | SqlError.SqlError>;
  /** Has the version that a person looked at in use. */
  readonly renew: (name: Skill.SkillName, found: Found) => Effect.Effect<void, NotFound | SqlError.SqlError>;
}

/** What a person has of a source, and how that changes. */
export const makeChoosing = Effect.fn("makeChoosing")(function* ({ offers, add, renew }: Choosing) {
  const store = yield* SkillStore;
  const names = yield* InstanceNames;

  const drop = Effect.fnUntraced(function* ({ name, source }: Skill.Skill) {
    if (source._tag === "BuiltIn") {
      return yield* invalid(
        "This skill comes with Loft or a plugin and would come back at the next start. Turn it off instead.",
      );
    }
    yield* store.remove(name);
    return yield* names.forget(refOf(SKILL, name));
  });
  /** What was said of all skills of a source counts for as long as there is one. */
  const forgetEmpty = Effect.fnUntraced(function* (dropped: ReadonlyArray<Skill.Skill>) {
    const groups = new Set(dropped.map(({ source }) => keyOf(source)));
    for (const { source } of yield* store.list) {
      groups.delete(keyOf(source));
    }
    groups.delete("");
    yield* Effect.forEach(groups, (key) => names.forgetGroup(key), { discard: true });
  });
  /** Those that are still there. */
  const lockedOf = (wanted: ReadonlyArray<Skill.SkillName>) =>
    Effect.map(
      Effect.forEach(wanted, (name) => store.locked(name)),
      (found) => found.filter((skill) => skill !== undefined),
    );

  return {
    remove: Effect.fnUntraced(function* (wanted: ReadonlyArray<Skill.SkillName>) {
      const gone = yield* lockedOf(wanted);
      yield* Effect.forEach(gone, drop, { discard: true });
      yield* forgetEmpty(gone);
    }),

    choose: Effect.fnUntraced(function* (
      { offerId, add: added, update, remove: dropped, ...scope }: Skill.ChooseSkills,
      newId?: string,
    ) {
      const { place, skills: shown } = yield* offers.shown(offerId);
      const group = keyOf(Skill.sourceIn(place, ""));
      /** One in use, if it is what the person has seen. What is not there any more is for the caller. */
      const seen = Effect.fnUntraced(function* ({ name, digest }: Skill.ChooseSkills["remove"][number]) {
        const skill = yield* store.locked(name);
        if (skill !== undefined && (group === "" || keyOf(skill.source) !== group)) {
          return yield* changed(name);
        }
        return { name, skill, isAsSeen: skill?.current.digest === digest };
      });
      const offered = Effect.fnUntraced(function* (folder: string, name: string) {
        const found = shown.find((one) => one.folder === folder);
        return found === undefined
          ? yield* invalid(`${name} is no longer at its source.`)
          : found.problems.length > 0
            ? yield* invalid(`${name} can't be imported. ${found.problems.join(". ")}`)
            : found;
      });

      const gone: Array<Skill.Skill> = [];
      for (const wanted of dropped) {
        const { name, skill, isAsSeen } = yield* seen(wanted);
        // One that is gone already is what was wanted: the same request may have done it.
        if (skill !== undefined) {
          if (!isAsSeen) {
            return yield* changed(name);
          }
          yield* drop(skill);
          gone.push(skill);
        }
      }
      for (const wanted of update) {
        const { name, skill, isAsSeen } = yield* seen(wanted);
        if (skill === undefined) {
          return yield* changed(name);
        }
        const found = yield* offered(Skill.folderOf(skill.source) ?? "", name);
        if (!isAsSeen && skill.current.digest !== found.digest) {
          return yield* changed(name);
        }
        yield* Effect.catchTag(renew(name, found), "NotFound", () => Effect.fail(changed(name)));
      }
      for (const { folder, name } of added) {
        const found = yield* offered(folder, name);
        const already = (yield* store.list).find(
          ({ source }) => group !== "" && keyOf(source) === group && Skill.folderOf(source) === folder,
        );
        if (already !== undefined) {
          return yield* invalid(`${already.name} was already imported from ${folder}. Check again.`);
        }
        yield* add(name, Skill.sourceIn(place, folder), found, scope, newId);
      }
      return yield* forgetEmpty(gone);
    }),
  };
});
