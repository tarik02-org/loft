import { asked, makeAtomically } from "@loft/database/Store";
import * as Skill from "@loft/domain/Skill";
import { SKILLS, updatableId } from "@loft/domain/Updatable";
import { UpdateFailed, type UpdatableThing, type KindOfThings } from "@loft/plugin/server/Updatables";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type * as Digest from "effect/crypto/Digest";

import { GitRemotes } from "../git/GitRemotes.ts";
import type { McpServers } from "../mcp/McpServers.ts";
import { explain } from "./error.ts";
import * as Folders from "./folders.ts";
import { readServer } from "./server.ts";
import type { Catalog } from "../catalog/Catalog.ts";
import type { Skills } from "./Skills.ts";
import { SkillStore } from "./SkillStore.ts";

/** Looks for newer versions of skills where they are from, and puts them beside those in use. */
export const makeSkillUpdates = Effect.fn("makeSkillUpdates")(function* () {
  const store = yield* SkillStore;
  const git = yield* GitRemotes;
  const atomically = yield* makeAtomically();
  const services = yield* Effect.context<Digest.Digest | McpServers>();

  /** What a place has now for the skills that are from there, or nothing if it is as it was. */
  const foundNow = Effect.fnUntraced(function* (place: Skill.SkillPlace, from: ReadonlyArray<Skill.Skill>) {
    if (place._tag === "Server") {
      return yield* readServer(place.server);
    }
    const remote = { ...place, by: "skills" } as const;
    const commit = yield* git.latest(remote);
    if (from.every(({ newer, current, problem }) => (newer ?? current).commit === commit && problem === null)) {
      return undefined;
    }
    const tree = yield* git.tree(remote);
    const folders = new Set(from.flatMap(({ source }) => Skill.folderOf(source) ?? []));
    const there = [...folders].filter((folder) =>
      tree.entries.some(({ path }) => folder === "" || path.startsWith(`${folder}/`)),
    );
    return yield* Folders.readSkills(tree, there, tree.commit);
  }, Effect.scoped);

  /** Puts what was found beside what is in use, if it differs. */
  const compare = Effect.fnUntraced(function* (before: Skill.Skill, found: Folders.Found | undefined) {
    const { name } = before;
    const skill = yield* store.locked(name);
    // It was removed meanwhile, and another one may have its name by now.
    if (skill === undefined || !Skill.isSameSource(skill.source, before.source)) {
      return;
    }
    if (found === undefined || found.problems.length > 0) {
      yield* store.setNewer(name, undefined);
      yield* store.noteChecked(
        [name],
        found === undefined
          ? "This skill is no longer at its source. Your copy stays."
          : `The newest version can't be used. ${found.problems.join(". ")}`,
      );
      return;
    }
    // The same files in a later commit are what the person approved.
    yield* found.digest === skill.current.digest ? store.confirm(name, found) : store.setNewer(name, found);
    yield* store.noteChecked([name], null);
  }, atomically);

  /** Says it of those that are still from there: another one may have the name by now, for which this says nothing. */
  const note = Effect.fnUntraced(function* (from: ReadonlyArray<Skill.Skill>, problem: string | null) {
    for (const { name, source } of from) {
      const skill = yield* store.locked(name);
      if (skill !== undefined && Skill.isSameSource(skill.source, source)) {
        yield* store.noteChecked([name], problem);
      }
    }
  }, atomically);

  const checking = yield* Semaphore.make(1);
  const checkPlace = Effect.fn("Skills.checkPlace")(
    function* (place: Skill.SkillPlace, from: ReadonlyArray<Skill.Skill>) {
      const there = yield* foundNow(place, from).pipe(
        Effect.catchTag(["RepositoryFailed", "CredentialUnfit", "SkillServerFailed"], (error) =>
          Effect.as(note(from, explain(error)), "failed" as const),
        ),
      );
      if (there === undefined) {
        yield* note(from, null);
      } else if (there !== "failed") {
        yield* Effect.forEach(
          from,
          (skill) =>
            compare(
              skill,
              there.find(({ folder }) => folder === Skill.folderOf(skill.source)),
            ),
          { discard: true },
        );
      }
    },
    Semaphore.withPermits(checking, 1),
    Effect.provideContext(services),
  );

  /** Looks once in each place that one of these is from, for all that are from there. */
  return Effect.fnUntraced(function* (isAsked: (skill: Skill.Skill) => boolean) {
    const places = new Map<string, { readonly place: Skill.SkillPlace; readonly from: Array<Skill.Skill> }>();
    for (const skill of yield* asked(store.list)) {
      const place = Skill.placeOf(skill.source);
      if (place !== undefined) {
        const key = Skill.encodeSkillPlaceJson(place);
        const known = places.get(key) ?? { place, from: [] };
        known.from.push(skill);
        places.set(key, known);
      }
    }
    yield* Effect.forEach(
      [...places.values()].filter(({ from }) => from.some(isAsked)),
      ({ place, from }) => checkPlace(place, from),
      { discard: true },
    );
  });
});

export const skillUpdates = (own: Skills["Service"], catalog: Catalog["Service"]): KindOfThings => ({
  id: SKILLS,
  title: "Skills",
  all: Effect.gen(function* () {
    const { updates } = yield* catalog.settings;
    return (yield* own.list).flatMap((skill): ReadonlyArray<UpdatableThing> => {
      const { name, source, current, newer, problem } = skill;
      if (Skill.placeOf(source) === undefined) {
        return [];
      }
      const canTake =
        updates?.kinds?.[SKILLS] === "itself" &&
        updates.exceptions?.[updatableId(SKILLS, name)] !== "manual" &&
        newer?.notes.length === 0;
      return [
        {
          id: name,
          name,
          version: (current.commit ?? current.digest).slice(0, 8),
          newer: newer === null ? undefined : (newer.commit ?? newer.digest).slice(0, 8),
          problem: problem ?? undefined,
          place: { page: "skills", row: name },
          update: canTake
            ? () =>
                Effect.catchTag(
                  own.takeNewer(skill),
                  "Rejected",
                  ({ message }) => new UpdateFailed({ detail: message }),
                )
            : { _tag: "Look" },
        },
      ];
    });
  }),
  check: own.checkAll,
});
