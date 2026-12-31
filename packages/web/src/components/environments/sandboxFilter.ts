import { chosenAs } from "@loft/plugin/client/facets";
import { useView } from "@loft/plugin/client/view";
import { SANDBOX_ORDERS } from "@loft/client/equipment/sandboxes";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** What somebody wants to see of the sandboxes: words, and what was chosen, as `chosenAs` writes it. */
const SandboxFilter = Schema.Struct({
  words: Schema.String,
  chosen: Schema.Array(Schema.String),
  order: Schema.Literals(SANDBOX_ORDERS.map(([id]) => id)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("name" as const)),
  ),
});
type SandboxFilter = typeof SandboxFilter.Type;

const ALL: SandboxFilter = { words: "", chosen: [], order: "name" };
/** Those whose templates say something else by now. */
export const WITH_UPDATE: SandboxFilter = { ...ALL, chosen: [chosenAs("update", "changed")] };

/** It is kept, as other views are, and may be set before one goes to the page. */
export const useSandboxFilter = () => useView("sandboxes/filter", SandboxFilter, ALL);
