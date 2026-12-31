import type { CallId } from "@loft/domain/CallId";
import type { CardId, CredentialCard } from "@loft/domain/CredentialCard";
import { CardCredential } from "@loft/domain/CredentialCard";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** One as it was shown: `identity` is that of `AnyCredential`, by which another one of its name is told from it. */
export const ShownCredential = Schema.Struct({ ...CardCredential.fields, identity: Schema.String });
export type ShownCredential = typeof ShownCredential.Type;

export interface KeptCard {
  readonly threadId: ThreadId;
  /** In milliseconds since the epoch. */
  readonly shownAt: number;
  readonly shown: ReadonlyArray<ShownCredential>;
}

interface CardCall {
  readonly threadId: ThreadId;
  readonly callId: CallId;
}

/** Which credentials agents have shown the person, by their names. Whoever takes a value by a card is held to it. */
export class CredentialCards extends Context.Service<
  CredentialCards,
  {
    /** The same call shows the same card, also where it runs again after a restart. */
    readonly show: (call: CardCall, shown: ReadonlyArray<ShownCredential>) => Effect.Effect<void>;
    /** Those of a call, or of the calls that it made in turn, as a thread has them. */
    readonly ofCall: (call: CardCall) => Effect.Effect<ReadonlyArray<CredentialCard>>;
    readonly get: (id: CardId) => Effect.Effect<KeptCard | undefined>;
  }
>()("@loft/server/credentials/CredentialCards") {}
