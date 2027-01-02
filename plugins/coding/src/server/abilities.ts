import type { ForgeAdapter } from "../contract/Adapters.ts";
import { Ability, Extra } from "../contract/Forge.ts";

/** What of an adapter tells of changes on a host: on its default one, or on all where it finds out whether it can. */
export const listeningAt = (adapter: ForgeAdapter | undefined, address: string): ForgeAdapter["code"] =>
  adapter !== undefined && (adapter.code?.hears !== undefined || adapter.forge.address === address)
    ? adapter.code
    : undefined;

/** What an adapter can do, by what it has. */
export const abilitiesOf = (adapter: ForgeAdapter): ReadonlyArray<Ability> =>
  Ability.literals.filter((name) => adapter[name] !== undefined);
export const extrasOf = (adapter: ForgeAdapter): ReadonlyArray<Extra> =>
  Extra.literals.filter((name) => adapter[name] !== undefined);
