import type { CredentialRef } from "@loft/domain/Credential";
import type * as Environment from "@loft/domain/Environment";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** What ssh is told of a key: where its agent listens, and the file with the public one. */
export interface SignsIn {
  readonly identityAgent: string;
  readonly identityFile: string;
}

/** Why there is no agent for a key, in words for a person. */
export class NotSigning extends Schema.TaggedError<NotSigning>()("NotSigning", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

/** How this server's ssh signs in with keys that are stored. */
export class SshIdentities extends Context.Service<
  SshIdentities,
  {
    /** Signs in with a stored key, for as long as this server is there. */
    readonly agentOf: (ref: CredentialRef) => Effect.Effect<SignsIn, NotSigning>;
    /** The same for an environment, whose use of the key is written down: ssh reads the public one from a file, and has the agent sign. */
    readonly signIn: (
      environment: Environment.Environment,
      ref: CredentialRef,
    ) => Effect.Effect<SignsIn, Environment.EnvironmentUnavailable>;
  }
>()("@loft/server/environments/SshIdentities") {}
