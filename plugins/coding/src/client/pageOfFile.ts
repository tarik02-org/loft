import * as UrlPath from "@loft/utils/UrlPath";

import type { Account, FileRef, Forge } from "../contract/Forge.ts";

/** Where its host shows a file; nothing if that is not known. */
export const pageOfFile = (
  { repository, commit, path }: Pick<FileRef, "repository" | "commit" | "path">,
  account: Pick<Account, "address"> | undefined,
  forge: Pick<Forge, "files"> | undefined,
): string | undefined =>
  account === undefined || forge?.files === undefined
    ? undefined
    : UrlPath.make`${UrlPath.raw(account.address)}/${UrlPath.segments(repository)}/${UrlPath.raw(forge.files)}/${commit}/${UrlPath.segments(path)}`;
