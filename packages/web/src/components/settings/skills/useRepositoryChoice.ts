import { useRepositoryFolders, useRepositoryRefs } from "@loft/client/queries/skills";
import { RepositoryUrl } from "@loft/domain/Skill";
import type { RepositoryFolders, RepositoryPlace, RepositoryRefs } from "@loft/domain/Skill";
import type { CredentialChoice } from "@loft/plugin/kit/CredentialField";
import { useSettledDown } from "@loft/ui/useSettledDown";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { placedIn } from "#/components/settings/skills/repositoryChoice.ts";
import { repositoryIn, repositoryName } from "#/components/settings/skills/skillFiles.ts";

/** Whoever types an address pauses within it too, and a host is asked each time. */
const PAUSE_MILLISECONDS = 700;

const isRepositoryUrl = Schema.is(RepositoryUrl);

export interface RepositoryChoice {
  readonly name: string;
  /** Says that an address is whole already, as one that was pasted. */
  readonly stands: (address: string) => void;
  /** Whether there is anything to choose a branch or a folder of. */
  readonly isOpen: boolean;
  /** Nothing while it is not known; somebody can write a name then. */
  readonly refs: RepositoryRefs | undefined;
  readonly folders: RepositoryFolders | undefined;
  readonly isAskingRefs: boolean;
  readonly isAskingFolders: boolean;
  readonly error: Error | null;
  /** `null` for the main one, where nobody knows how that is called. */
  readonly ref: string | null;
  readonly setRef: (ref: string | null) => void;
  readonly folder: string;
  readonly setFolder: (folder: string) => void;
  /** Where to look. Of the main branch none is said, so that it stays that one, however it is called. */
  readonly place: Omit<RepositoryPlace, "credential">;
}

/**
 * The branch and the folder that are chosen at an address. What a repository has is asked for as soon as its
 * address stands. One that is read with a credential which is only being entered is not asked before that is saved.
 */
export function useRepositoryChoice(address: string, credential: CredentialChoice | undefined): RepositoryChoice {
  /** The last one that came as a whole, as one that is pasted. */
  const [whole, setWhole] = useState("");
  const [picked, setPicked] = useState<{
    readonly for: string;
    readonly ref?: string | null;
    readonly folder?: string;
  }>({ for: "" });
  const paused = useSettledDown(address, PAUSE_MILLISECONDS);
  const typed = repositoryIn(address.trim());
  const isWhole = (address === whole || address === paused) && isRepositoryUrl(typed.url);
  const repository =
    isWhole && credential?._tag !== "New"
      ? { url: typed.url, credential: credential?._tag === "Stored" ? credential.ref : null }
      : undefined;

  const refs = useRepositoryRefs(repository);
  const main = refs.data?.main ?? null;
  const own = picked.for === address ? picked : undefined;
  const named = placedIn(typed, refs.data);
  const ref = own?.ref === undefined ? (named.ref ?? main) : own.ref;
  const asked = ref === main ? null : ref;
  const folders = useRepositoryFolders(refs.data === undefined ? undefined : repository, asked);
  const wanted = own?.folder ?? named.folder;
  const isThere =
    folders.data === undefined || folders.data.isCut || folders.data.folders.some(({ path }) => path === wanted);
  const folder = isThere ? wanted : "";

  const pick = (next: Pick<typeof picked, "ref" | "folder">) => {
    setPicked({ ...own, for: address, ...next });
  };
  return {
    name: repositoryName(typed.url),
    stands: setWhole,
    isOpen: isRepositoryUrl(typed.url) && refs.error === null,
    refs: refs.data,
    folders: folders.data,
    isAskingRefs: refs.isFetching && refs.data === undefined,
    isAskingFolders: folders.isFetching && folders.data === undefined,
    error: refs.error ?? folders.error,
    ref,
    setRef: (next) => {
      pick({ ref: next });
    },
    folder,
    setFolder: (next) => {
      pick({ folder: next });
    },
    place: { _tag: "Repository", url: typed.url, ref: asked, folder },
  };
}
