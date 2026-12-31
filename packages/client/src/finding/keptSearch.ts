import { ProjectId } from "@loft/domain/Project";
import { Speaker } from "@loft/domain/Speaker";
import { ZoneId } from "@loft/domain/Zone";
import { usePreference } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";

import { NO_FILTERS } from "#/search/search.ts";

export const KeptSearch = Schema.Struct({
  words: Schema.String,
  who: Schema.NullOr(Speaker),
  projectId: Schema.NullOr(ProjectId),
  zoneId: Schema.NullOr(ZoneId),
  settled: Schema.NullOr(Schema.Boolean),
});
export type KeptSearch = typeof KeptSearch.Type;
const NO_SEARCH: KeptSearch = { words: "", ...NO_FILTERS };

/** What the search over all threads was last asked for, which it begins with. */
export const useKeptSearch = () => usePreference("search", KeptSearch, NO_SEARCH);
