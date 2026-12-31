import type { Access, Account, Issue, Person, Pull } from "./Forge.ts";

/** Whether somebody is the account. Jira tells them apart by an ID alone, as several people may have the same name. */
export const isSelf = (person: Person | null, account: Pick<Account, "person"> | undefined): boolean => {
  if (person === null || account === undefined) {
    return false;
  }
  const { login, known } = account.person;
  return known !== undefined && person.known !== undefined
    ? known.id === person.known.id
    : person.login.toLowerCase() === login.toLowerCase();
};

/** What an account may do with a pull request or an issue, as far as that is known without asking its host each time. */
export interface Rights {
  /** Whether the account has opened it. */
  readonly isOwn: boolean;
  /** Its title and text, whether it is open, and what it goes into. */
  readonly mayEdit: boolean;
  /** Its labels and people, its checks, and the merge. */
  readonly mayManage: boolean;
}

/**
 * `unknown` is that of a host that did not say: then it may, and the host refuses it if not. Without any it is still on its
 * way.
 */
export function rightsOf(
  { author }: Pick<Pull | Issue, "author">,
  account: Pick<Account, "person"> | undefined,
  access: Access | undefined,
): Rights {
  const isOwn = isSelf(author, account);
  const mayManage = access === "write" || access === "unknown";
  return { isOwn, mayManage, mayEdit: isOwn || mayManage };
}
