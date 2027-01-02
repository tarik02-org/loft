import * as Cache from "effect/Cache";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { Accounts } from "../contract/Accounts.ts";
import type { PullFile, RepositoryRef } from "../contract/Forge.ts";
import { foldsOf } from "./folds.ts";
import type { Attributes } from "./folds.ts";
import { attributesIn } from "./gitattributes.ts";

/** As many commits are remembered with their attributes, which stay as they are for good. */
const KEPT = 200;

/** One account may see what another does not. */
class CommitThere extends Data.Class<Pick<RepositoryRef, "accountId" | "repository"> & { readonly commit: string }> {}

const saysNothing = (): Attributes => new Map();

/**
 * Says which files of a change are folded, by the `.gitattributes` at the top of the repository as it was before: if it
 * were that of the change, whoever makes one could fold what nobody should see.
 */
export const makeMarking = Effect.fn("makeMarking")(function* () {
  const accounts = yield* Accounts;
  const attributes = yield* Cache.makeWith(
    ({ accountId, repository, commit }: CommitThere) =>
      accounts
        .askCode(accountId, (code, host) => code.file({ ...host, repository, commit, path: ".gitattributes" }))
        .pipe(
          Effect.map((file) => (file._tag === "Text" ? attributesIn(file.text) : saysNothing)),
          Effect.catchIf(
            ({ reason }) => reason._tag === "Missing",
            () => Effect.succeed(saysNothing),
          ),
        ),
    { capacity: KEPT, timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 day" : 0) },
  );

  return Effect.fnUntraced(function* (
    { accountId, repository }: RepositoryRef,
    files: ReadonlyArray<PullFile>,
    before = files.find((file) => file.before !== undefined)?.before,
  ) {
    const says =
      before === undefined
        ? saysNothing
        : yield* Cache.get(attributes, new CommitThere({ accountId, repository, commit: before })).pipe(
            // The changes are there, also if this is not.
            Effect.tapError((error) => Effect.logWarning("The attributes of a repository could not be read", error)),
            Effect.orElseSucceed(() => saysNothing),
          );

    return files.map(({ folds: byHost, ...file }): PullFile => {
      const folds = foldsOf(file.path, says(file.path), byHost);
      return folds === undefined ? file : { ...file, folds };
    });
  });
});
