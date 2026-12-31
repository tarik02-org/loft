import { chosenAs } from "@loft/plugin/client/facets";
import { useView } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";

/** What somebody wants to see of the sandboxes: words, and what was chosen, as `chosenAs` writes it. */
const SandboxFilter = Schema.Struct({ words: Schema.String, chosen: Schema.Array(Schema.String) });
type SandboxFilter = typeof SandboxFilter.Type;

const ALL: SandboxFilter = { words: "", chosen: [] };
/** Those whose templates say something else by now. */
export const WITH_UPDATE: SandboxFilter = { words: "", chosen: [chosenAs("update", "changed")] };

/** It is kept, as other views are, and may be set before one goes to the page. */
export const useSandboxFilter = () => useView("sandboxes/filter", SandboxFilter, ALL);
