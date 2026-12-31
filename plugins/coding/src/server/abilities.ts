import type { ForgeAdapter } from "../contract/Adapters.ts";
import { Ability, Extra } from "../contract/Forge.ts";

/** What an adapter can do, by what it has. */
export const abilitiesOf = (adapter: ForgeAdapter): ReadonlyArray<Ability> =>
  Ability.literals.filter((name) => adapter[name] !== undefined);
export const extrasOf = (adapter: ForgeAdapter): ReadonlyArray<Extra> =>
  Extra.literals.filter((name) => adapter[name] !== undefined);
