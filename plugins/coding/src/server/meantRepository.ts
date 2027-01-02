import { Caller } from "@loft/plugin/server/Caller";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";

import type { ForgeAdapter } from "../contract/Adapters.ts";
import { ForgeProblem, accountName, isSameRepository } from "../contract/Forge.ts";
import type { Ability } from "../contract/Forge.ts";
import type { AccountHere } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";
import { Links } from "./Links.ts";
import { Repositories, refOf } from "./Repositories.ts";
import { makeUsable, refused } from "./usable.ts";

const isOfCode = (wants: Ability): boolean => wants === "code" || wants === "repos";

/** What it is in there: a host may have pull requests in repositories, and issues in projects. */
const placeOn = (adapter: ForgeAdapter | undefined, wants: Ability) =>
  isOfCode(wants) ? "repository" : adapter?.forge.issuesIn;

/** Finds the repository or the project that an agent means by a name, or by nothing. */
export const makeMeantRepository = Effect.fn("makeMeantRepository")(function* () {
  const forges = yield* Forges;
  const links = yield* Links;
  const repositories = yield* Repositories;
  const usable = yield* makeUsable();

  /** A repository that is not checked out here, or a project, on whichever host it is. */
  const elsewhere = Effect.fnUntraced(function* (wants: Ability, name: string, all: ReadonlyArray<AccountHere>) {
    if (!UrlPath.canHold(name)) {
      return yield* refused(`"${name}" is not the name of a repository or a project.`);
    }
    const adapters = yield* forges.adapters;
    const place = name.includes("/") ? "repository" : "project";
    const repository = place === "project" ? name.toUpperCase() : name;
    const among = all.filter(({ kind }) => placeOn(adapters.get(kind), wants) === place);
    if (among.length === 0) {
      return yield* refused(
        place === "project"
          ? `"${name}" is not the name of a repository, such as acme/app${isOfCode(wants) ? "" : ", and there is no account on a host with projects"}.`
          : `"${name}" is the name of a repository, and there is no account on a host with issues in them.`,
      );
    }
    const choices = yield* Effect.forEach(
      new Set(among.map(({ address }) => address)),
      (address) => repositories.choice({ address, repository }, among),
      { concurrency: "unbounded" },
    );
    const seen = choices.filter(({ accountId }) => accountId !== null);
    const [choice, ...others] = seen;
    if (choice === undefined) {
      return yield* new ForgeProblem({
        reason: { _tag: "Missing" },
        detail: choices.map(({ problem }) => problem).join(" "),
      });
    }
    if (others.length === 0) {
      return yield* refOf(choice);
    }
    // Of several hosts, that of the main account is meant.
    const main = seen.find(({ accountId }) => among.some(({ id, isMain }) => isMain && id === accountId));
    if (main === undefined) {
      const names = seen.flatMap(({ accountId }) => among.filter(({ id }) => id === accountId)).map(accountName);
      return yield* refused(
        `There is a ${repository} on several hosts. Say in \`account\` which one is meant: ${names.join(", ")}.`,
      );
    }
    return yield* refOf(main);
  });

  /** With the branch that it has here. */
  return Effect.fnUntraced(function* (wants: Ability, name: string | undefined, account: string | undefined) {
    const { projectId } = yield* Caller;
    const among = yield* usable(wants, account);
    const adapters = yield* forges.adapters;
    const inRepositories = among.filter(({ kind }) => placeOn(adapters.get(kind), wants) === "repository");
    const checkouts = (yield* links.checkouts(projectId)).filter(({ address }) =>
      inRepositories.some((one) => one.address === address),
    );
    const fitting = checkouts.filter((checkout) => name === undefined || isSameRepository(checkout.repository, name));
    const [found, ...others] = fitting;
    if (found === undefined) {
      return name === undefined
        ? yield* refused(
            wants === "tracker"
              ? "Say in which project."
              : "No repository is checked out here that Loft has an account for. Say which one is meant.",
          )
        : { ...(yield* elsewhere(wants, name, among)), branch: null };
    }
    if (others.some((other) => !isSameRepository(other.repository, found.repository))) {
      const names = [...new Set(checkouts.map((checkout) => checkout.repository))].join(", ");
      return yield* refused(`Several are checked out here: ${names}. Say which one is meant.`);
    }
    if (others.some(({ address }) => address !== found.address)) {
      const hosts = [...new Set(fitting.map(({ address }) => new URL(address).host))].join(", ");
      return yield* refused(
        `${found.repository} is checked out here from several hosts: ${hosts}. Say its account in \`account\`.`,
      );
    }
    // It may have been found with one that agents here do not have.
    const isTheirs = account === undefined && among.some(({ id }) => id === found.accountId);
    const choice = isTheirs ? found : yield* repositories.choice(found, among);
    return { ...(yield* refOf(choice)), branch: found.branch };
  });
});
