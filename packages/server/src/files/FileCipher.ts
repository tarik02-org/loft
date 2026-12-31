import type * as Project from "@loft/domain/Project";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { ask } from "@loft/database/Store";
import { makeKeys } from "../secrets/keys.ts";
import { makeSealing } from "../secrets/sealing.ts";
import { WorkspaceFileStore } from "./WorkspaceFileStore.ts";

const KEYS_HELD = 200;
/** These keys are bound to no row: they were sealed so, and what one encrypts is bound to its file. */
const NO_PLACE = "";

/** Encrypts what projects keep, each with a key of its own: without it a removed one cannot be read from a backup. */
export const makeFileCipher = Effect.fn("makeFileCipher")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const files = yield* WorkspaceFileStore;
  const projectKeys = yield* makeKeys();
  const sealing = yield* makeSealing();

  /** That of a project, made if it has none yet: a part of the transaction that this is asked in. */
  const load = Effect.fnUntraced(function* (id: Project.ProjectId) {
    if ((yield* ask(files.key(id))) === undefined) {
      // Another process may have been first, and then its key is the one.
      yield* ask(files.addKey(id, yield* projectKeys.fresh(NO_PLACE)));
    }
    const sealed = yield* Effect.orDie(Effect.fromNullishOr(yield* ask(files.key(id))));
    return yield* projectKeys.open(sealed, NO_PLACE);
  });
  const held = yield* Cache.make({ capacity: KEYS_HELD, lookup: load });
  const keyOf = Effect.fnUntraced(function* (id: Project.ProjectId) {
    const known = yield* Cache.getSuccess(held, id);
    if (Option.isSome(known)) {
      return known.value;
    }
    const key = yield* load(id);
    // One that a transaction made is gone if that is undone, and whatever it sealed later could never be opened.
    yield* sql.afterCommit(Cache.set(held, id, key));
    return key;
  });

  // Bound to the file's id, so content moved to another row in the database does not open there.
  return {
    seal: Effect.fn("FileCipher.seal")(function* (id: Project.ProjectId, fileId: string, bytes: Uint8Array) {
      return yield* sealing.seal(yield* keyOf(id), bytes, fileId);
    }),
    open: Effect.fn("FileCipher.open")(function* (id: Project.ProjectId, fileId: string, sealed: Uint8Array) {
      return yield* Effect.orDie(sealing.open(yield* keyOf(id), sealed, fileId));
    }),
  };
});
