import * as Schema from "effect/Schema";

import { AccountId } from "./contract/Forge.ts";

/** By which automations know the searches of hosts. */
export const SEARCH = "coding/search";

/** A search of a host, in its own words, with the account that it is done with. */
export const Search = Schema.Struct({ accountId: AccountId, query: Schema.NonEmptyString });
export type Search = typeof Search.Type;
