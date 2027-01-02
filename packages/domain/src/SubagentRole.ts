import * as Schema from "effect/Schema";

import { Effort } from "./Model.ts";
import { Chosen, LONGEST_PURPOSE } from "./Profile.ts";
import type { Said } from "./Settings.ts";

/** The kind of work that an agent gives to a subagent. Any other work has the usual model for subagents. */
export const SubagentRole = Schema.Literals(["quick", "hard", "review"]);
export type SubagentRole = typeof SubagentRole.Type;

/** What each is for, as agents read it where nobody says it in other words. */
export const ROLE_PURPOSES: Readonly<Record<SubagentRole, string>> = {
  quick: "Searching, reading, small mechanical changes",
  hard: "Design, and faults that are hard to find",
  review: "Reviewing work that is done",
};

export const RoleSettings = Schema.Struct({
  model: Schema.optionalKey(Chosen),
  /** Of a model; a profile has its own. */
  effort: Schema.optionalKey(Effort),
  /** What it is for, in place of `ROLE_PURPOSES`. */
  purpose: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_PURPOSE))),
});
export type RoleSettings = typeof RoleSettings.Type;

export interface RoleModel extends Pick<RoleSettings, "effort"> {
  readonly model: Chosen;
}
export const modelOfRole = ({ model, effort }: RoleSettings): RoleModel | undefined =>
  model === undefined ? undefined : { model, ...(effort === undefined ? {} : { effort }) };

/** A model goes with its effort. What the role is for may be from another place. */
export interface SaidRole {
  readonly model: Said<RoleModel> | undefined;
  readonly purpose: Said<string> | undefined;
}
export type Roles = Readonly<Record<SubagentRole, SaidRole>>;

export interface SetRole {
  readonly role: SubagentRole;
  readonly purpose: string;
}

/** Those that have a model. Agents are told of no others. */
export const setRoles = (roles: Roles): ReadonlyArray<SetRole> =>
  SubagentRole.literals.flatMap((role) => {
    const { model, purpose } = roles[role];
    return model === undefined ? [] : [{ role, purpose: purpose?.value ?? ROLE_PURPOSES[role] }];
  });
