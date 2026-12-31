import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { hashSecret, newSecret } from "../secrets/token.ts";
import { DataDirectory } from "../site/DataDirectory.ts";

// On their own computer a person signs in by what they are to its system: whoever may write in the data folder is the
// owner, as with the link for a password. There is a file for each secret, called by its hash and by when it is over.

const FOLDER = "sign-ins";
const LASTS = Duration.minutes(1);
const NAME = /^(?<hash>[\da-f]{64})\.(?<until>\d+)$/;

const folderOf = Effect.gen(function* () {
  return (yield* Path.Path).join((yield* DataDirectory).path, FOLDER);
});

const found = Effect.fnUntraced(function* (folder: string) {
  const names = yield* (yield* FileSystem.FileSystem).readDirectory(folder);
  const time = yield* Clock.currentTimeMillis;
  return names.map((name) => {
    const { hash, until } = NAME.exec(name)?.groups ?? {};
    return { name, hash, isOver: until === undefined || Number(until) <= time };
  });
});

/** A secret that signs somebody in, once. */
export const issueOwnSignIn = Effect.fn("issueOwnSignIn")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* folderOf;
  yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });
  for (const { name, isOver } of yield* found(folder)) {
    yield* isOver ? Effect.ignore(fs.remove(path.join(folder, name))) : Effect.void;
  }
  const secret = yield* newSecret;
  const until = (yield* Clock.currentTimeMillis) + Duration.toMillis(LASTS);
  yield* fs.writeFile(path.join(folder, `${yield* hashSecret(secret)}.${until}`), new Uint8Array(), { mode: 0o600 });
  return secret;
});

/** Whether the secret signs somebody in, which it does not any more from then on. */
export const redeemOwnSignIn = Effect.fn("redeemOwnSignIn")(function* (secret: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* folderOf;
  const wanted = yield* hashSecret(secret);
  const one = (yield* Effect.orElseSucceed(found(folder), () => [])).find(({ hash }) => hash === wanted);
  if (one === undefined) {
    return false;
  }
  // Of several who bring it at once, only one can give the file another name. Several may well remove it.
  const used = path.join(folder, `${one.name}.used`);
  const isFirst = yield* Effect.isSuccess(fs.rename(path.join(folder, one.name), used));
  yield* isFirst ? Effect.ignore(fs.remove(used)) : Effect.void;
  return isFirst && !one.isOver;
});
