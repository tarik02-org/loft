import type { LfsPointer, LfsPointers } from "@loft/domain/LfsPointer";
import { placeFileUrl } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import type { ChangedFile, RepositoryId } from "@loft/domain/Repository";
import { shownAs } from "@loft/domain/mimeType";
import * as UrlPath from "@loft/utils/UrlPath";

import type { Account, Forge, PullFile, RepositoryRef } from "../contract/Forge.ts";
import { pictureOnHost } from "../contract/pictures.ts";
import { BLOB, PLUGIN } from "../topics.ts";
import { pictureUrl } from "./pictures.ts";

/** Where the server has a file before and after its changes. */
interface Places {
  readonly before?: string;
  readonly now?: string;
}

const NOWHERE = /^0+$/;

/**
 * Of a file in a checkout: as it was by what Git calls its content, and as it is there now. `patch` is what Git says of it,
 * which names both contents, and none if only the name or the mode is another one.
 */
export const picturesThere = (
  { projectId, checkoutId }: { readonly projectId: ProjectId; readonly checkoutId: RepositoryId },
  { path, from, kind }: ChangedFile,
  patch: string,
): Places | undefined => {
  const [, before, now] = /^index ([0-9a-f]+)\.\.([0-9a-f]+)/m.exec(patch) ?? [];
  if (before === undefined || now === undefined) {
    return undefined;
  }

  const file = UrlPath.raw(placeFileUrl(projectId, { _tag: "Repository", repositoryId: checkoutId }, path));
  return {
    ...(NOWHERE.test(before)
      ? {}
      : {
          before: UrlPath.make`/api/plugins/${PLUGIN}/at/${BLOB}?checkout=${checkoutId}&blob=${before}&path=${from ?? path}`,
        }),
    // It is read anew once it is another one.
    ...(kind === "Deleted" ? {} : { now: UrlPath.make`${file}&at=${now}` }),
  };
};

interface OnHost {
  readonly ref: RepositoryRef;
  readonly account: Pick<Account, "address">;
  readonly forge: Forge;
  /** What the changes are of. */
  readonly commit: string;
  readonly stored?: LfsPointers | undefined;
}

/** Of a file that a pull request or a commit changes, as its host has it. */
export const picturesOnHost = (
  { ref, account, forge, commit, stored }: OnHost,
  { path, from, kind, commit: has = commit, before }: PullFile,
): Places => {
  const urlOf = (at: string | undefined, name: string, pointer: LfsPointer | undefined) => {
    const address =
      at === undefined || !UrlPath.canHold(name)
        ? undefined
        : pictureOnHost(
            { address: account.address, repository: ref.repository },
            forge,
            UrlPath.make`${UrlPath.raw(account.address)}/${UrlPath.segments(ref.repository)}/raw/${at}/${UrlPath.segments(name)}`,
          );
    return address === undefined
      ? undefined
      : pictureUrl(ref, address, { stored: pointer, isSaved: shownAs(name) === undefined });
  };
  const was = kind === "Added" ? undefined : urlOf(kind === "Deleted" ? has : before, from ?? path, stored?.before);
  const now = kind === "Deleted" ? undefined : urlOf(has, path, stored?.now);

  return { ...(was === undefined ? {} : { before: was }), ...(now === undefined ? {} : { now }) };
};
