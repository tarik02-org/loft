import { folderOf, groupFrom, sourceIn } from "@loft/domain/Skill";
import type { ChooseSkills, FoundSkill, Skill, SkillOffer, SkillPlace } from "@loft/domain/Skill";
import * as PosixPath from "@loft/utils/PosixPath";

/** A skill of a place, as somebody chooses of it. */
export interface Choosable {
  /** In that place. */
  readonly folder: string;
  /** What is there now; nothing if it is gone. */
  readonly found: FoundSkill | undefined;
  /** What is taken of it; nothing if it is not here. */
  readonly taken: Skill | undefined;
  /** Whether what is there is another version than the one in use, and can be used. */
  readonly isNewer: boolean;
}

/** What a skill calls itself, or what its folder is called. */
export const titleOf = ({ folder, found, taken }: Pick<Choosable, "folder" | "found" | "taken">): string =>
  taken?.name ?? ((found?.name ?? "") || PosixPath.name(`/${folder}`) || "Unnamed");

const isWithin = (folder: string, place: SkillPlace): boolean =>
  place._tag === "Server" || place.folder === "" || `${folder}/`.startsWith(`${place.folder}/`);

/** First those that somebody has to decide about, then the others that are here, and then all else that is there. */
const orderOf = ({ found, taken, isNewer }: Choosable): number =>
  taken === undefined ? 3 : isNewer ? 0 : found === undefined ? 1 : 2;

/** All that is there, and what is taken from there but is gone. An upload is nowhere, so nothing is taken from it yet. */
export function choosablesOf(
  { skills }: SkillOffer,
  place: SkillPlace | undefined,
  known: ReadonlyArray<Skill>,
): ReadonlyArray<Choosable> {
  const group = groupFrom(sourceIn(place, ""))?.key;
  const taken = new Map(
    known.flatMap((skill) => {
      const folder = folderOf(skill.source);
      return folder !== undefined && group !== undefined && groupFrom(skill.source)?.key === group
        ? [[folder, skill] as const]
        : [];
    }),
  );
  const there = new Set(skills.map(({ folder }) => folder));
  const gone = [...taken].filter(([folder]) => !there.has(folder) && place !== undefined && isWithin(folder, place));
  return [
    ...skills.map((found): Choosable => {
      const here = taken.get(found.folder);
      return {
        folder: found.folder,
        found,
        taken: here,
        isNewer: here !== undefined && here.current.digest !== found.digest && found.problems.length === 0,
      };
    }),
    ...gone.map(([folder, skill]): Choosable => ({ folder, found: undefined, taken: skill, isNewer: false })),
  ].toSorted((one, other) => orderOf(one) - orderOf(other));
}

/** What somebody has ticked otherwise than it was, by folders. */
export interface Ticks {
  readonly added: ReadonlySet<string>;
  readonly dropped: ReadonlySet<string>;
  readonly updated: ReadonlySet<string>;
}
export const NO_TICKS: Ticks = { added: new Set(), dropped: new Set(), updated: new Set() };

export const toggled = (folders: ReadonlySet<string>, folder: string): ReadonlySet<string> => {
  const next = new Set(folders);
  if (!next.delete(folder)) {
    next.add(folder);
  }
  return next;
};

/** What the ticks come to. One that is removed is not updated too. */
export function chosenIn(
  all: ReadonlyArray<Choosable>,
  { added, dropped, updated }: Ticks,
  nameOf: (folder: string) => ChooseSkills["add"][number]["name"] | undefined,
): Omit<ChooseSkills, "offerId"> {
  const seen = all.flatMap(({ folder, taken, isNewer }) =>
    taken === undefined ? [] : [{ folder, isNewer, seen: { name: taken.name, digest: taken.current.digest } }],
  );
  return {
    add: all.flatMap(({ folder, taken }) => {
      const name = nameOf(folder);
      return taken === undefined && added.has(folder) && name !== undefined ? [{ folder, name }] : [];
    }),
    update: seen
      .filter(({ folder, isNewer }) => isNewer && updated.has(folder) && !dropped.has(folder))
      .map((one) => one.seen),
    remove: seen.filter(({ folder }) => dropped.has(folder)).map((one) => one.seen),
  };
}

/** What the button says that does all of it: `Add 1, update 2`. */
export function sayChosen({ add, update, remove }: Omit<ChooseSkills, "offerId">): string {
  const said = [
    add.length === 0 ? "" : `add ${add.length}`,
    update.length === 0 ? "" : `update ${update.length}`,
    remove.length === 0 ? "" : `remove ${remove.length}`,
  ]
    .filter((part) => part !== "")
    .join(", ");
  return said === "" ? "Save" : `${said.charAt(0).toUpperCase()}${said.slice(1)}`;
}

/** The folder that all of these are in. */
export function folderAround(folders: ReadonlyArray<string>): string {
  const [first = "", ...others] = folders;
  const parts = first.split("/");
  while (parts.length > 0 && !others.every((folder) => `${folder}/`.startsWith(`${parts.join("/")}/`))) {
    parts.pop();
  }
  return parts.join("/");
}
