import type { PluginTarget } from "@loft/domain/Mention";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { CommitRef, ItemRef } from "./contract/Forge.ts";

/** A pull request or an issue as a message speaks of it: `loft:coding/pull/<account>/acme/app/12`. */
export const mentionOf = ({ accountId, repository, kind, number }: ItemRef): Pick<PluginTarget, "kind" | "id"> => ({
  kind,
  id: `${accountId}/${repository}/${number}`,
});

const ID = /^(?<accountId>[^/]+)\/(?<repository>.+)\/(?<number>\d{1,15})$/;
const decodeRef = Schema.decodeUnknownOption(ItemRef);

/** The other way round. Anybody may write a link, so it may be of nothing. */
export function refOfMention(kind: ItemRef["kind"], id: string): ItemRef | undefined {
  const { accountId, repository, number } = ID.exec(id)?.groups ?? {};
  return Option.getOrUndefined(decodeRef({ accountId, repository, kind, number: Number(number) }));
}

/** What has changed in the checkouts of a project, by its ID: `loft:coding/changes/<project>`. */
export const CHANGES = "changes";

export const COMMIT = "commit";

/** A commit: `loft:coding/commit/<account>/acme/app/<commit>`, with `/-/12` before the last if a pull request is known. */
export const mentionOfCommit = ({
  accountId,
  repository,
  commit,
  pull,
}: CommitRef): Pick<PluginTarget, "kind" | "id"> => ({
  kind: COMMIT,
  id: [accountId, repository, ...(pull === undefined ? [] : ["-", pull]), commit].join("/"),
});

const COMMIT_ID = /^(?<accountId>[^/]+)\/(?<repository>.+?)(?:\/-\/(?<pull>\d{1,15}))?\/(?<commit>[^/]+)$/;
const decodeCommit = Schema.decodeUnknownOption(CommitRef);

export function commitOfMention(id: string): CommitRef | undefined {
  const { pull, ...ref } = COMMIT_ID.exec(id)?.groups ?? {};
  return Option.getOrUndefined(decodeCommit({ ...ref, ...(pull === undefined ? {} : { pull: Number(pull) }) }));
}
