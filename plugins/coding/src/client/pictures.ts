import type { LfsPointer } from "@loft/domain/LfsPointer";
import * as UrlPath from "@loft/utils/UrlPath";

import type { RepositoryRef } from "../contract/Forge.ts";
import { isVideo, nameInAddress, pictureOnHost, videoOnHost } from "../contract/pictures.ts";
import { PICTURE, PLUGIN } from "../topics.ts";
import { useForgeOf } from "./coding.ts";
import { sizeIn } from "./words.ts";

interface HowGot {
  /** Where the repository has only a pointer to it. */
  readonly stored?: LfsPointer | undefined;
  /** For one that is no picture, and only saved. */
  readonly isSaved?: boolean;
}

/** Where Loft has a picture of a host, which it gets as the account. */
export const pictureUrl = (
  { accountId, repository }: RepositoryRef,
  address: string,
  { stored, isSaved = false }: HowGot = {},
): string => {
  const url = UrlPath.make`/api/plugins/${PLUGIN}/at/${PICTURE}?account=${accountId}&repository=${repository}&address=${address}`;
  const inLfs = stored === undefined ? "" : UrlPath.make`&oid=${stored.oid}&size=${String(stored.size)}`;

  return `${url}${inLfs}${isSaved ? "&saved=true" : ""}`;
};

/** Finds the pictures and videos of the host in texts about something in a repository. */
export function useOfHost({ accountId, repository }: RepositoryRef) {
  const { account, forge } = useForgeOf({ accountId });
  const find = (known: typeof pictureOnHost) => (address: string) => {
    const page =
      account === undefined || forge === undefined
        ? undefined
        : known({ address: account.address, repository }, forge, address);
    return page === undefined
      ? undefined
      : {
          url: pictureUrl({ accountId, repository }, page),
          name: nameInAddress(page),
          page,
          isVideo: known === videoOnHost || isVideo(page),
          ...sizeIn(address),
        };
  };
  return { picture: find(pictureOnHost), video: find(videoOnHost) };
}
