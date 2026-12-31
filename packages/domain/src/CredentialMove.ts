import * as Schema from "effect/Schema";

import { CredentialRef } from "./Credential.ts";
import { ProjectId } from "./ProjectId.ts";
import { SecretUser } from "./Secret.ts";
import { Zones } from "./Zones.ts";

/** Where a credential is moved to. */
export const CredentialHome = Schema.Union([
  /** It is there in this project and those inside it, and nowhere else. */
  Schema.TaggedStruct("Project", { projectId: ProjectId }),
  Schema.TaggedStruct("Zones", { zones: Zones }),
]);
export type CredentialHome = typeof CredentialHome.Type;

/** What moving one would change. */
export const CredentialMove = Schema.Struct({
  /** What it is called there. */
  ref: CredentialRef,
  /** Why it cannot be; nothing is changed then. */
  problem: Schema.NullOr(Schema.String),
  /** What uses it or speaks of it, and does not get it any more. */
  loses: Schema.Array(SecretUser),
});
export type CredentialMove = typeof CredentialMove.Type;
