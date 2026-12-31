import { throughOutages } from "@loft/database/statements";
import type { CredentialRef } from "@loft/domain/Credential";
import { Self } from "@loft/plugin/Self";
import type { SignInWith } from "@loft/plugin/server/Keychain";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import type { Accounts } from "../contract/Accounts.ts";
import type { ForgeKind, ForgeProblem, HostSite } from "../contract/Forge.ts";
import { TOPICS } from "../topics.ts";
import type { AccountStore } from "./accountStore.ts";
import { Forges } from "./Forges.ts";

/** How often it is looked which hosts sign-ins open: people change that on pages of the service. */
const SITES_EVERY = "30 minutes";
/** Plugins that know the hosts start after this one. */
const SITES_FIRST = "1 minute";
const NOT_OPEN = "Its sign-in does not open this site any more. Sign in again, and let Loft into it";

interface OpenSitesOptions {
  readonly store: AccountStore;
  readonly signInOf: (credential: CredentialRef) => Effect.Effect<SignInWith, ForgeProblem>;
  readonly ask: Accounts["Service"]["ask"];
}

/** Knows which hosts sign-ins open that open several, and looks again now and then for as long as the scope is there. */
export const makeOpenSites = Effect.fn("makeOpenSites")(function* ({ store, signInOf, ask }: OpenSitesOptions) {
  const forges = yield* Forges;
  const { tell } = yield* Self;
  const { list, note, setOpens } = store;
  const opened = new Map<CredentialRef, { readonly kind: ForgeKind; readonly sites: ReadonlyArray<HostSite> }>();

  const sitesOf = Effect.fnUntraced(function* (kind: ForgeKind, credential: CredentialRef) {
    const several = (yield* forges.adapters).get(kind)?.sites;
    if (several === undefined) {
      return undefined;
    }
    const { token, connection } = yield* signInOf(credential);
    return connection?.address === several.signInAt ? yield* several.openedBy(token) : undefined;
  });

  const look = Effect.fn("Accounts.sites")(function* (kind: ForgeKind, credential: CredentialRef) {
    const sites = yield* sitesOf(kind, credential);
    if (sites !== undefined) {
      opened.set(credential, { kind, sites });
    }
    const its = (yield* list).filter((account) => account.kind === kind && account.credential === credential);
    const opensNow = (yield* forges.adapters).get(kind)?.opens;
    for (const { id, address, problem } of its) {
      if (sites !== undefined && !sites.some((site) => site.address === address)) {
        yield* note(id, NOT_OPEN);
        continue;
      }
      if (problem === NOT_OPEN) {
        yield* note(id, null);
      }
      if (opensNow !== undefined) {
        // It stays what it was where the host does not say it now.
        yield* ask(id, (_adapter, host) => opensNow(host)).pipe(
          Effect.flatMap((opens) => setOpens(id, opens)),
          Effect.catchTag("ForgeProblem", (error) =>
            Effect.logDebug("It is not known what an account opens", { accountId: id, error }),
          ),
        );
      }
    }
    yield* tell(TOPICS.accounts);
    return sites ?? [];
  });

  const lookForAll = Effect.gen(function* () {
    const signIns = new Map((yield* list).map(({ kind, credential }) => [credential, kind]));
    yield* Effect.forEach(
      signIns,
      ([credential, kind]) =>
        Effect.catchTag(look(kind, credential), "ForgeProblem", (error) =>
          Effect.logDebug("It is not known which sites a sign-in opens", { credential, error }),
        ),
      { discard: true },
    );
  });
  yield* throughOutages(lookForAll).pipe(
    Effect.catchDefect((defect) => Effect.logError("Sites were not looked for", { defect })),
    Effect.repeat(Schedule.spaced(SITES_EVERY)),
    Effect.delay(SITES_FIRST),
    Effect.forkScoped,
  );

  return {
    look,
    /** Those that accounts have the sign-in for, and that no account is on. */
    unused: Effect.map(list, (all) =>
      [...opened].flatMap(([credential, { kind, sites }]) => {
        const its = all.filter((account) => account.credential === credential);
        return its.length === 0
          ? []
          : sites
              .filter(({ address }) => !its.some((account) => account.address === address))
              .map(({ address, name }) => ({ address, name, kind, credential }));
      }),
    ),
  };
});
