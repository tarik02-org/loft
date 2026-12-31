import type { CredentialRef } from "@loft/domain/Credential";
import type { Known, Who } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import type { Zones } from "@loft/domain/Zones";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Opening } from "../Opening.ts";
import type { Caller } from "./Caller.ts";

/** Why a service does not say who is there, in words for a person. */
export class PeopleProblem extends Schema.TaggedError<PeopleProblem>()("PeopleProblem", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

/** Somewhere that a service can be asked, with an account there. */
export interface PeopleAt {
  /** Of the account, for the source alone. */
  readonly key: string;
  /** What people call the place: `github.com`, `acme.atlassian.net`. */
  readonly name: string;
  /** What the account is signed in with. Only its zones hear of people there, unless others are said. */
  readonly credential: CredentialRef;
  /** Those that hear of people there, where the credential is in none, so that no agent can ask for it. */
  readonly zones?: Zones;
  /** Why it does not work now, as far as that is known. */
  readonly problem: string | null;
}

/** A service that knows people. */
export interface PeopleSource {
  /** The ID of the plugin, as `Who` has it. */
  readonly service: string;
  /** For people: `GitHub`. */
  readonly name: string;
  /**
   * Whether others may keep how people are called there. Where they may not, they keep the ID, and ask again whenever they
   * show somebody.
   */
  readonly areNamesKept: boolean;
  readonly list: Effect.Effect<ReadonlyArray<PeopleAt>>;
  /** Whose the account is; nothing if the service does not say who that is for good. */
  readonly me: (at: PeopleAt) => Effect.Effect<Known | undefined, PeopleProblem>;
  /** How somebody is called now; nothing if they are of another place, or nobody there has the ID. */
  readonly lookUp: (at: PeopleAt, who: Who) => Effect.Effect<Known | undefined, PeopleProblem>;
  /** Those whom a person may mean by the beginning of a name. The best ones first, and no more than fit in a list. */
  readonly search: (at: PeopleAt, words: string) => Effect.Effect<ReadonlyArray<Known>, PeopleProblem>;
  /** How a text there speaks of somebody, in Markdown, so that they hear of it: `@anna-k`. `label` is what the text calls them. */
  readonly write: (known: Known, label: string) => string;
  /**
   * An email address that the service has confirmed to be theirs, and that others may see. Without it, the service says
   * nothing of the kind: an address that somebody only wrote down themselves is none.
   */
  readonly confirmedAddress?: (at: PeopleAt, who: Who) => Effect.Effect<Redacted.Redacted | undefined, PeopleProblem>;
}

/** Whom Loft is at a service. */
export interface OwnPerson {
  readonly known: Known;
  /** Those of the account that there are now. */
  readonly zoneIds: ReadonlyArray<ZoneId>;
}

/** Where people can be looked for. */
export interface PeoplePlace extends Pick<PeopleAt, "key" | "name" | "problem"> {
  readonly service: string;
  readonly serviceName: string;
}

/**
 * The people of all services. Whoever asks says for which zones: what accounts of others see is not told. In several at
 * once, an account has to be in all of them, and in none there is nobody.
 *
 * A plugin that has accounts at a service adds who people there are. A source is known by the ID of the plugin, and any
 * other is refused.
 */
export class People extends Opening<
  People,
  PeopleSource,
  {
    /** What services with people are called, by their IDs. */
    readonly services: Effect.Effect<ReadonlyMap<string, string>>;
    /** By each account that works and says whose it is. A service is asked about an account once in a day. */
    readonly own: Effect.Effect<ReadonlyArray<OwnPerson>>;
    /** Each once, however many accounts are there. */
    readonly places: (zoneIds: ReadonlyArray<ZoneId>) => Effect.Effect<ReadonlyArray<PeoplePlace>>;
    /** One place at a time, as some answer later than others. */
    readonly search: (
      at: Pick<PeoplePlace, "service" | "key">,
      words: string,
      zoneIds: ReadonlyArray<ZoneId>,
    ) => Effect.Effect<ReadonlyArray<Known>, PeopleProblem>;
    /** How somebody is called now, or was a few minutes ago; nothing if no service says it. */
    readonly lookUp: (who: Who, zoneIds: ReadonlyArray<ZoneId>) => Effect.Effect<Known | undefined>;
    /**
     * A text of an agent as it goes to a service: whom it names by a link of Loft is named there as that service does it, by
     * the handle that they have now. Whoever has none there is called by their name, and hears nothing.
     */
    readonly written: (text: string, at: Pick<PeoplePlace, "service" | "key">) => Effect.Effect<string, never, Caller>;
    /**
     * The same for the same confirmed address in any service, and nothing that somebody could tell the address by. Nothing
     * if no service has confirmed one.
     */
    readonly addressMark: (
      who: Who,
      zoneIds: ReadonlyArray<ZoneId>,
    ) => Effect.Effect<string | undefined, PeopleProblem>;
    /** What of it may be kept. Of a service that does not run that is the ID, as nobody says more. */
    readonly toKeep: (known: Known) => Effect.Effect<Known>;
  }
>()("@loft/plugin/server/People") {}
