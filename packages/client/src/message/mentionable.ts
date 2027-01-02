import { ENV, kindOf, nameOf, SKILL } from "@loft/domain/Equipment";
import { isFolderPath, parseFileId } from "@loft/domain/FilePlace";
import type { Mention, MentionKind, Sign } from "@loft/domain/Mention";
import type * as Settings from "@loft/domain/Settings";
import type * as Terminal from "@loft/domain/Terminal";
import type * as Project from "@loft/domain/Project";
import { byId, insideOf, lineTo } from "@loft/domain/projectTree";
import { parseSettingsId } from "@loft/domain/settingsLinks";
import { settingsTitle } from "@loft/domain/settingsPages";
import * as PosixPath from "@loft/utils/PosixPath";
import * as SearchWords from "@loft/utils/SearchWords";

import { byBeginning } from "#/commands/slash.ts";
import { fitsTogether, placed } from "#/equipment/equipment.ts";
import type { Written } from "#/equipment/equipment.ts";
import type { Placed } from "@loft/domain/Instance";
import { skillsFor } from "#/message/skillSearch.ts";
import { aloneIn, nameOf as rowName } from "#/projects/listed.ts";
import type { Branch } from "#/projects/threadList.ts";
import { fullName, threadList } from "#/projects/threadList.ts";
import type { useEquipmentLists, useWorkLists } from "#/queries/together.ts";

export interface Mentionable {
  readonly kind: MentionKind;
  readonly id: string;
  readonly label: string;
  /** What tells it from others with the same name. */
  readonly hint: string;
  /** What is typed for it, where its ID has more: the skill `forms` of a server is `office/forms`. */
  readonly name?: string | undefined;
}

const nameOfFile = (id: string): string | undefined => {
  const path = parseFileId(id)?.path;
  return path === undefined ? undefined : `${PosixPath.name(path.replace(/\/$/, ""))}${isFolderPath(path) ? "/" : ""}`;
};

const EACH = 5;
const EACH_FOUND = 8;

/** Terminals by their environments, numbered where one has several. */
export function terminalNames(terminals: ReadonlyArray<Terminal.Terminal>): ReadonlyMap<Terminal.TerminalId, string> {
  const seen = new Map<string, number>();
  return new Map(
    terminals.map(({ id, title }) => {
      const number = (seen.get(title) ?? 0) + 1;
      seen.set(title, number);
      return [id, number === 1 ? title : `${title} ${number}`];
    }),
  );
}

/** What a message speaks of for a terminal: one of the `shells` of its project, or that of an agent's command. */
export const mentionOfTerminal = (
  { id, title }: Pick<Terminal.Terminal, "id" | "title">,
  shells: ReadonlyArray<Terminal.Terminal>,
): Mention => ({ kind: "terminal", id, label: `terminal ${terminalNames(shells).get(id) ?? title}` });

type Known = Pick<
  ReturnType<typeof useWorkLists> & ReturnType<typeof useEquipmentLists>,
  | "zones"
  | "environments"
  | "projects"
  | "threads"
  | "older"
  | "requests"
  | "subscriptions"
  | "waits"
  | "outcomes"
  | "equipment"
>;

interface Place {
  /** With what was brought in and sent away, or will be with the first message. */
  readonly equipment: Written;
  /** The project written in; none before there is one. */
  readonly project: Project.Project | undefined;
  readonly terminals: ReadonlyArray<Terminal.Terminal>;
  /** What is said for it, such as how usual something is there. */
  readonly settings: Settings.Resolved;
}

/** All projects: this one, what it is inside of, what is inside of it and beside it, then the others, the last used first. */
function near(projects: ReadonlyArray<Project.Project>, id: Project.ProjectId | null): ReadonlyArray<Project.Project> {
  const line = lineTo(byId(projects), id);
  const own = line.at(-1);
  const inside = new Set(own === undefined ? [] : insideOf(projects, own.id));
  const isBeside = ({ parentId }: Project.Project) => parentId !== null && parentId === own?.parentId;
  // From the nearest up, so the later in the line the nearer.
  const groups = [...line.toReversed().map((one) => new Set([one])), inside, new Set(projects.filter(isBeside))];
  const placeOf = (one: Project.Project): number => {
    const at = groups.findIndex((group) => group.has(one));
    return at === -1 ? groups.length : at;
  };
  return projects.toSorted((one, other) => placeOf(one) - placeOf(other) || other.touchedAt - one.touchedAt);
}

/** What threads there work with, or could: what is here comes first. */
const equipped = (known: Known, { equipment, settings }: Place): ReadonlyArray<Placed> =>
  placed(known, equipment, settings).toSorted(
    (one, other) => Number(other.standing === "here") - Number(one.standing === "here"),
  );

/** The skills a message can call: all that are not turned off there. */
const callable = (known: Known, place: Place): ReadonlyArray<Mentionable> =>
  equipped(known, place)
    .filter(({ instance: { ref }, standing }) => kindOf(ref) === SKILL && standing !== "off")
    .map(({ instance: { ref, about } }) => ({ kind: "skill", id: nameOf(ref), label: nameOf(ref), hint: about }));

/** What a sign offers for what was typed after it. */
export function suggested(
  known: Known,
  place: Place,
  sign: Sign,
  query: string,
  ofServers: ReadonlyArray<Mentionable> = [],
): ReadonlyArray<Mentionable> {
  switch (sign) {
    case "@":
      return mentionable(known, place, query);
    case "#":
      // Only plugins know what has a number.
      return [];
    case "$":
      return skillsFor([...callable(known, place), ...ofServers], query);
    case "/":
      // Only names are looked in: a path such as `/usr` must not find one by accident.
      return byBeginning(callable(known, place), query, ({ id }) => id);
  }
}

/** What the row of a project or a thread is in a message. */
export function mentionOfRow(branch: Branch): Mention {
  const thread = aloneIn(branch);
  return thread === undefined
    ? { kind: "project", id: branch.project.id, label: branch.project.name }
    : { kind: "thread", id: thread.id, label: rowName(branch) };
}

/**
 * Whether it is called what Loft calls it, so that its name does not say something else than it is. Of what only plugins
 * know nobody can tell here.
 */
export function isCalledSo(
  { projects, threads, environments, equipment }: Pick<Known, "projects" | "threads" | "environments" | "equipment">,
  { plugin, kind, id, label }: Mention,
): boolean {
  if (plugin !== undefined) {
    return false;
  }
  switch (kind) {
    case "project":
    case "environment":
      return (kind === "project" ? projects : environments).some((one) => one.id === id && one.name === label);
    case "thread":
      return threads.some((one) => one.id === id && one.title === label);
    case "equipment":
      return label === (equipment.find(({ ref }) => ref === id)?.title ?? id);
    case "skill":
      return label === id;
    case "files":
      return label === "files";
    case "file":
      return label === nameOfFile(id);
    case "settings": {
      const target = parseSettingsId(id);
      return target !== undefined && label === settingsTitle(target);
    }
    case "terminal":
    case "message":
    case "attachment":
    case "capture":
      return false;
  }
}

/** Whether `@` would offer it there, by its zone. Only projects and threads are looked at. */
export function canMention(known: Known, place: Pick<Place, "equipment">, { plugin, kind, id }: Mention): boolean {
  const thread = known.threads.find((one) => one.id === id);
  const projectId = plugin !== undefined ? undefined : kind === "thread" ? thread?.projectId : id;
  const project = known.projects.find((one) => one.id === projectId);
  return project === undefined || project.zoneId === place.equipment.zoneId;
}

/** What a message can speak of: only what its project may work with, the likeliest first. */
function mentionable(known: Known, place: Place, query: string): ReadonlyArray<Mentionable> {
  const { equipment, project, terminals } = place;
  const words = SearchWords.of(query);
  const { parentId, environmentIds, zoneId } = equipment;
  const names = terminalNames(terminals);

  const kinds: ReadonlyArray<readonly [MentionKind, ReadonlyArray<Omit<Mentionable, "kind">>]> = [
    [
      "environment",
      known.environments
        .filter(({ id }) => fitsTogether(known, { parentId, environmentIds: [...environmentIds, id] }, zoneId))
        .map(({ id, name }) => ({ id, label: name, hint: environmentIds.includes(id) ? "attached" : "" })),
    ],
    [
      "equipment",
      equipped(known, place)
        .filter(({ instance: { ref } }) => ![ENV, SKILL].includes(kindOf(ref)))
        .map(({ instance: { ref, title, kindName }, standing }) => ({
          id: ref,
          label: title ?? ref,
          name: nameOf(ref),
          hint: standing === "here" ? `${kindName}, here` : kindName,
        })),
    ],
    ["terminal", terminals.map(({ id }) => ({ id, label: `terminal ${names.get(id) ?? ""}`, hint: "" }))],
    [
      "project",
      near(known.projects, project?.id ?? parentId)
        .filter((one) => one.zoneId === zoneId)
        .map(({ id, name, parentId: inside }) => ({
          id,
          label: name,
          hint: inside === null ? "" : fullName(byId(known.projects), inside),
        })),
    ],
    [
      "thread",
      threadList(known, "")
        .filter((entry) => entry.project.zoneId === zoneId)
        .flatMap(({ threads, settled, project: { name } }) =>
          [...threads, ...settled].map(({ id, title }) => ({ id, label: title, hint: title === name ? "" : name })),
        ),
    ],
  ];
  const calledOf = ({ label, name = label }: Omit<Mentionable, "kind">) => name;
  const found = kinds.flatMap(([kind, all]) =>
    SearchWords.byRank(
      all.filter(({ label, hint }) => SearchWords.areIn(`${kind} ${label} ${hint}`, words)),
      query,
      calledOf,
    )
      .slice(0, words.length === 0 ? EACH : EACH_FOUND)
      .map(({ id, label, hint, name }): Mentionable => ({
        kind,
        id,
        label,
        hint,
        name,
      })),
  );
  // Of all kinds together: what is called so comes before what only has it somewhere.
  return SearchWords.byRank(found, query, calledOf);
}
