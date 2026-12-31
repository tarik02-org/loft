import { usePreference } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";

import type { Folds } from "#/projects/threadList.ts";

const FoldsKept = Schema.Record(Schema.String, Schema.Boolean);
const NO_FOLDS: Folds = {};
/** Which projects are folded in the sidebar. */
export const useFolds = () => usePreference("sidebar/folds", FoldsKept, NO_FOLDS);
