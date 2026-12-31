import type { InsteadOfLogin } from "@loft/plugin/server/Tools";

import type { GivenCommits } from "../credentials/given.ts";
import ASKED from "./gitLogin.sh" with { type: "text" };

// Where agents have something in the place of a login, Git ends with that in its words. It is told so as a helper for
// passwords, which comes after those in files, and before the ones of the command itself: `gitLogin.sh` leaves it to these.

/** What agents use in the place of a login for Git, by the origin of its host. */
export type UsesByHost = ReadonlyMap<string, string>;

const originOf = (address: string) => URL.parse(address)?.origin;

/** The first that is said of a host counts. */
export const usesByHost = (all: ReadonlyArray<InsteadOfLogin>): UsesByHost =>
  new Map(
    all.toReversed().flatMap(({ address, use }) => {
      const origin = originOf(address);
      return origin === undefined ? [] : [[origin, use] as const];
    }),
  );

export const useAt = (uses: UsesByHost, address: string): string | undefined => uses.get(originOf(address) ?? "");

/** Adds to what Git is told that it asks nobody for a login on these hosts. */
export const withoutAsking = (uses: UsesByHost, commits: GivenCommits | undefined): GivenCommits | undefined =>
  uses.size === 0
    ? commits
    : {
        ...(commits ?? { signer: null, folder: null }),
        config: {
          ...commits?.config,
          "loft.login": ASKED,
          ...Object.fromEntries(
            [...uses].flatMap(([origin, use], index) => [
              [`loft.login${index}`, use],
              [`credential.${origin}.helper`, `!sh -c "$(git config loft.login)" loft ${index}`],
            ]),
          ),
        },
      };
