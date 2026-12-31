import * as Schema from "effect/Schema";

import { BASICS, Line, wordOf } from "./Permission.ts";
import type { Chain, Said, Saying } from "./Permission.ts";
import { ProjectId } from "./Project.ts";
import { ZoneId } from "./Zone.ts";

export const PolicyId = Schema.String.pipe(Schema.brand("PolicyId"));
export type PolicyId = typeof PolicyId.Type;

/** Where a policy holds: for a project, for all that is inside of it too. */
export const Holding = Schema.Union([
  Schema.TaggedStruct("Everywhere", {}),
  Schema.TaggedStruct("Zone", { zoneId: ZoneId }),
  Schema.TaggedStruct("Project", { projectId: ProjectId }),
]);
export type Holding = typeof Holding.Type;

/** What agents may do, with a name, for several places to share. */
export const Policy = Schema.Struct({
  id: PolicyId,
  name: Schema.String,
  lines: Schema.Array(Line),
  holds: Schema.Array(Holding),
});
export type Policy = typeof Policy.Type;

export const LONGEST_NAME = 40;
/** What the policy with the rules of a project is called: as the project, as far as there is room for that. */
export const nameForProject = (project: string): string => project.slice(0, LONGEST_NAME).trim();

export const SavePolicy = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_NAME)),
  lines: Schema.Array(Line),
  holds: Schema.Array(Holding),
});
export type SavePolicy = typeof SavePolicy.Type;

/** A place with what it is inside of, the widest first. */
interface At {
  readonly zoneId: ZoneId | null;
  readonly projectIds: ReadonlyArray<ProjectId>;
}

/** The policies that hold in a place, from the farthest to the nearest: everywhere, its zone, then each project. */
export const policiesAt = (
  all: ReadonlyArray<Policy>,
  { zoneId, projectIds }: At,
): ReadonlyArray<ReadonlyArray<Policy>> => {
  const holding = (isMeant: (one: Holding) => boolean) => all.filter(({ holds }) => holds.some(isMeant));
  return [
    holding(({ _tag }) => _tag === "Everywhere"),
    holding((one) => one._tag === "Zone" && one.zoneId === zoneId),
    ...projectIds.map((id) => holding((one) => one._tag === "Project" && one.projectId === id)),
  ];
};

const sayingOf = ({ name, lines }: Pick<Policy, "name" | "lines">): Saying => ({
  by: { kind: "policy", name },
  lines,
});

/** All that is said in a place beside levels, from what is there for everybody to the nearest. */
export type Sayings = ReadonlyArray<ReadonlyArray<Saying>>;
/** The same with what the policies say. */
export const sayingsIn = (all: ReadonlyArray<Policy>, at: At): Sayings =>
  [[BASICS]].concat(policiesAt(all, at).map((policies) => policies.map(sayingOf)));

/** What else is said: of the thing by itself, which is only nearer than what is there for everybody, and nearer than policies. */
interface Beside {
  readonly usual?: ReadonlyArray<Saying>;
  readonly nearer?: Sayings;
}
/** What holds there. */
export const heardIn = (
  chain: Chain,
  [basics = [], ...policies]: Sayings,
  { usual = [], nearer = [] }: Beside = {},
): Said | undefined => wordOf(chain, [basics, usual, ...policies, ...nearer]);
