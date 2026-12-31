import * as Schema from "effect/Schema";

/** How rules, settings and agents name one: `loft/github-token`. */
export const CredentialRef = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,40}\/\S{1,200}$/)).pipe(
  Schema.brand("CredentialRef"),
);
export type CredentialRef = typeof CredentialRef.Type;

/** Before what the name of one that belongs to a project ends with. No name that anybody enters has it. */
export const OF_PROJECT = "~";
/** By its name alone, as those have it who know nothing else of it. */
export const isOfProject = (ref: CredentialRef): boolean => ref.includes(OF_PROJECT);

/** One that whole zones can use, or Loft itself. One of a project cannot: others would learn of it, and it ends with that. */
export const SharedCredentialRef = CredentialRef.check(
  Schema.makeFilter((ref) => !isOfProject(ref) || "It belongs to one project, and only that can use it"),
);
