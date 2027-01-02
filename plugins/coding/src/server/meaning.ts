import { Caller } from "@loft/plugin/server/Caller";
import * as Effect from "effect/Effect";

import { accountName, itemKey, nameOf, shortNameOf } from "../contract/Forge.ts";
import type { Ability, ForgeProblem, ItemRef } from "../contract/Forge.ts";
import { pictureOnHost } from "../contract/pictures.ts";
import { itemAt } from "../pages.ts";
import { Accounts } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";
import { Links } from "./Links.ts";
import { makeMeantRepository } from "./meantRepository.ts";
import { readReference } from "./references.ts";
import { Repositories, refOf } from "./Repositories.ts";
import { makeUsable, refused } from "./usable.ts";

const KINDS: Readonly<Record<ItemRef["kind"], string>> = { pull: "a pull request", issue: "an issue" };

/** What agents mean by a name, an address, or nothing. */
export const makeMeaning = Effect.fn("makeMeaning")(function* () {
  const accounts = yield* Accounts;
  const forges = yield* Forges;
  const links = yield* Links;
  const repositories = yield* Repositories;
  const usable = yield* makeUsable();
  const repository = yield* makeMeantRepository();

  /** One that the thread is about goes on with the account it was linked with, if agents there have that. */
  const linked = Effect.fnUntraced(function* (isMeant: (ref: ItemRef, address: string | undefined) => boolean) {
    const { threadId, projectId } = yield* Caller;
    const all = yield* accounts.list;
    const here = yield* accounts.hereIn(projectId, threadId);
    const found = yield* Effect.forEach(
      (yield* links.ofThread(threadId)).map(({ ref }) => ref),
      Effect.fnUntraced(function* (ref) {
        const address = all.find(({ id }) => id === ref.accountId)?.address;
        if (address === undefined || !isMeant(ref, address)) {
          return [];
        }
        if (here.some(({ id }) => id === ref.accountId)) {
          return [ref];
        }
        const { accountId } = yield* repositories.choice({ address, repository: ref.repository }, here);
        return accountId === null ? [] : [{ ...ref, accountId }];
      }),
    );
    return found.flat();
  });

  /** The pull request or issue that a page is of. */
  const itemOfPage = Effect.fnUntraced(function* (page: string, wanted: ItemRef["kind"], account: string | undefined) {
    const adapters = yield* forges.adapters;
    const among = yield* usable(undefined, account);
    const item = itemAt(page, among, (kind) => adapters.get(kind)?.forge.pages);
    if (item === undefined) {
      return yield* refused(
        "This is not the address of a pull request or an issue on a host that Loft has an account on",
      );
    }
    const { address, repository: named, kind, number } = item;
    // A host may count both by themselves, so the same number can be of something else.
    if (kind !== wanted) {
      return yield* refused(`This is the address of ${KINDS[kind]}, and not of ${KINDS[wanted]}`);
    }
    const [link] =
      account === undefined
        ? yield* linked((ref, host) => itemKey(host, ref) === itemKey(address, { repository: named, kind, number }))
        : [];
    return (
      link ?? { ...(yield* refOf(yield* repositories.choice({ address, repository: named }, among))), kind, number }
    );
  });

  /** The same with the account that an agent named. */
  const withAccount = Effect.fnUntraced(function* (ref: ItemRef, name: string) {
    const among = yield* usable(undefined, name);
    const address = (yield* accounts.list).find(({ id }) => id === ref.accountId)?.address;
    if (address === undefined || !among.some((one) => one.address === address)) {
      return yield* refused(`"${name}" is no account on the host that ${ref.repository} is on`);
    }
    return { ...ref, ...(yield* refOf(yield* repositories.choice({ address, repository: ref.repository }, among))) };
  });

  /** One without a name is what the conversation is about, if that is one alone. */
  const only = Effect.fnUntraced(function* (kind: ItemRef["kind"], account: string | undefined) {
    const [first, ...others] = yield* linked((ref) => ref.kind === kind);
    if (first === undefined) {
      return yield* refused("This conversation is not about any yet. Say which one is meant.");
    }
    if (others.length > 0) {
      return yield* refused("This conversation is about several. Say which one is meant.");
    }
    return account === undefined ? first : yield* withAccount(first, account);
  });

  /** The pull request or issue an agent means. */
  const item = Effect.fnUntraced(function* (
    text: string | undefined,
    kind: ItemRef["kind"],
    account: string | undefined,
  ): Effect.fn.Return<ItemRef, ForgeProblem, Caller> {
    if (text === undefined) {
      return yield* only(kind, account);
    }
    const reference = readReference(text);
    if (reference === undefined) {
      return yield* refused(`"${text}" is neither an address nor a name such as acme/app#12 or ABC-12`);
    }
    if (reference._tag === "Address") {
      return yield* itemOfPage(reference.address, kind, account);
    }
    const { repository: name, number } = reference;
    const known =
      name === undefined || account !== undefined
        ? []
        : yield* linked((ref) => itemKey(undefined, ref) === itemKey(undefined, { repository: name, kind, number }));
    const [link, ...others] = known;
    if (link !== undefined && others.length === 0) {
      return link;
    }
    const { accountId, repository: at } = yield* repository(kind === "pull" ? "code" : "issues", name, account);
    return { accountId, repository: at, kind, number };
  });

  /** The account to do something with that is in no repository yet, or in all of a host. */
  const host = Effect.fnUntraced(function* (wants: Ability, account: string | undefined) {
    const among = yield* usable(wants, account);
    const [first, ...others] = among.filter(({ problem }) => problem === null);
    if (first === undefined) {
      return yield* refused(among.map((one) => `${accountName(one)}: ${one.problem}`).join(" "));
    }
    return first.isMain || others.every(({ address }) => address === first.address)
      ? first
      : yield* refused(
          `There are several hosts. Say in \`account\` which one is meant: ${among.map(accountName).join(", ")}.`,
        );
  });

  /** Where a picture of a text is. That of a tracker is in no repository, and is known by its address alone. */
  const picture = Effect.fnUntraced(function* (
    address: string,
    { repository: name, account }: { readonly repository: string | undefined; readonly account: string | undefined },
  ) {
    const adapters = yield* forges.adapters;
    const tracker = (yield* usable(undefined, account)).find((one) => {
      const adapter = adapters.get(one.kind);
      return (
        adapter !== undefined &&
        adapter.repos === undefined &&
        pictureOnHost({ address: one.address, repository: "" }, adapter.forge, address) !== undefined
      );
    });
    return tracker === undefined
      ? yield* repository("repos", name, account)
      : { accountId: tracker.id, repository: name ?? "", branch: null };
  });

  return {
    repository,
    picture,
    item,
    host,
    /** Whether there is one, or the account that was named is on one. */
    hasTracker: (account: string | undefined) =>
      usable("tracker", account).pipe(
        Effect.as(true),
        Effect.catchTag("ForgeProblem", () => Effect.succeed(false)),
      ),
    /** What each is called: `acme/app#12`, `ABC-12`; without its repository only `#12`. */
    naming: Effect.gen(function* () {
      const adapters = yield* forges.adapters;
      const its = new Map((yield* accounts.list).map(({ id, kind }) => [id, adapters.get(kind)?.forge]));
      return (ref: ItemRef, isShort = false) => (isShort ? shortNameOf : nameOf)(ref, its.get(ref.accountId));
    }),
  };
});
