import type { Account, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { accountName } from "@loft/plugin-coding/contract/Forge";
import { Accounts } from "@loft/plugin-coding/contract/Accounts";
import { Caller } from "@loft/plugin/server/Caller";
import * as Effect from "effect/Effect";

import type { PageAddress } from "../confluencePage.ts";
import { pageAt } from "../confluencePage.ts";
import { refused } from "./answers.ts";
import { CONFLUENCE, FORGE } from "./forge.ts";

export interface MeantPage extends Pick<PageAddress, "site" | "id"> {
  readonly account: Account;
}

const goesBy = (account: Account, name: string): boolean =>
  [account.person.login, account.name, `${account.kind}/${account.name}`, accountName(account)].some(
    (one) => one.toLowerCase() === name.trim().toLowerCase(),
  );

const isOurs = ({ kind }: Account) => kind === FORGE.kind;
const isOpen = ({ opens }: Account) => opens.includes(CONFLUENCE);

/** Which account opens a site, or a page of it. They are those of `coding`: one sign-in is for Jira too. */
export const makeConfluenceAccounts = Effect.fn("makeConfluenceAccounts")(function* () {
  const accounts = yield* Accounts;

  /** What agents of the thread have, the main one first. */
  const here = Effect.gen(function* () {
    // Asked before each message, and most have none of these.
    if (!(yield* accounts.list).some((account) => isOurs(account) && isOpen(account))) {
      return [];
    }
    const { projectId, threadId } = yield* Caller;
    return (yield* accounts.hereIn(projectId, threadId)).filter(isOurs);
  });

  const among = Effect.fnUntraced(function* (
    all: ReadonlyArray<Account>,
    { site, name }: { readonly site?: string | undefined; readonly name?: string | undefined },
  ): Effect.fn.Return<readonly [Account, ...ReadonlyArray<Account>], ForgeProblem> {
    const there = all.filter(
      (account) => (site === undefined || account.address === site) && (name === undefined || goesBy(account, name)),
    );
    const [first] = there;
    if (first === undefined) {
      const what = name === undefined ? "" : ` "${name}"`;
      const where = site === undefined ? "" : ` on ${new URL(site).host}`;
      return yield* refused(`Loft has no account${what}${where} that this conversation may use`);
    }
    const [open, ...others] = there.filter(isOpen);
    return open === undefined
      ? yield* refused(
          `${accountName(first)} does not open Confluence. If its site has one, the person can add that to an account that was signed in on Atlassian's page: Connections, Coding, "Add Confluence…" in its menu.`,
        )
      : [open, ...others];
  });

  const pageOn = Effect.fnUntraced(function* (page: string, all: ReadonlyArray<Account>, name: string | undefined) {
    const said = page.trim();
    const address = pageAt(said);
    if (address === undefined && !/^\d+$/.test(said)) {
      return yield* refused(
        `"${page}" is neither the address of a page in Confluence nor its number. A short link has to be opened first.`,
      );
    }
    const [account, ...others] = yield* among(all, { site: address?.site, name });
    if (address === undefined && others.some((other) => other.address !== account.address)) {
      return yield* refused("There are several sites. Say the page by its address, or the account.");
    }
    return { account, site: account.address, id: address?.id ?? said } satisfies MeantPage;
  });

  return {
    accounts,
    /** Whether agents of the thread have one that opens a Confluence. */
    areThere: Effect.map(here, (all) => all.some(isOpen)),
    /** The one to search with. */
    one: Effect.fnUntraced(function* (name: string | undefined) {
      const [account] = yield* among(yield* here, { name });
      return account;
    }),
    page: Effect.fnUntraced(function* (page: string, name: string | undefined) {
      return yield* pageOn(page, yield* here, name);
    }),
    /** A page that a message speaks of may be read with any account that a person may use there. */
    spokenPage: Effect.fnUntraced(function* (page: string) {
      const { projectId } = yield* Caller;
      return yield* pageOn(page, (yield* accounts.usableIn(projectId)).filter(isOurs), undefined);
    }),
  };
});
