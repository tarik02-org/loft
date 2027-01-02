import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Mac from "effect/crypto/Mac";

import { hashSecret, newSecret } from "../secrets/token.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { Site } from "../site/Site.ts";

const Stored = Schema.fromJsonString(
  Schema.Struct({
    hash: Schema.String,
    /** In milliseconds since the epoch. */
    expiresAt: Schema.NullOr(Schema.Finite),
  }),
);
const encodeStored = Schema.encodeEffect(Stored);
const decodeStored = Schema.decodeUnknownOption(Stored);

/**
 * The link that sets the password. There is one at most, and its hash is a file in the data directory: a command can
 * then make one while the server runs, which alone may open PGlite's database.
 */
const linkFile = Effect.map(DataDirectory, ({ path }) => `${path}/setup-link`);

/** Makes a link, which replaces the one before. */
export const issueSetupLink = Effect.fn("issueSetupLink")(function* (
  /** Without it, the link works until there is a password, or the server starts again. */
  lasts?: Duration.Duration,
) {
  const fs = yield* FileSystem.FileSystem;
  const secret = yield* newSecret;
  const expiresAt = lasts === undefined ? null : (yield* Clock.currentTimeMillis) + Duration.toMillis(lasts);
  const stored = yield* encodeStored({ hash: yield* hashSecret(secret), expiresAt });
  yield* fs.writeFileString(yield* linkFile, stored, { mode: 0o600 });
  // Browsers do not send what is after `#`, so the secret is in no proxy's log.
  return `${(yield* Site).home}/#setup=${secret}`;
});

export const dropSetupLink = Effect.fn("dropSetupLink")(function* () {
  yield* (yield* FileSystem.FileSystem).remove(yield* linkFile, { force: true });
});

/** Whether the secret is of the link there is, which is gone from then on. */
export const redeemSetupLink = Effect.fn("redeemSetupLink")(function* (secret: string, hasPassword: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(yield* linkFile).pipe(Effect.option);
  const stored = Option.flatMap(text, decodeStored);
  if (Option.isNone(stored)) {
    return false;
  }
  const { hash, expiresAt } = stored.value;
  // Several servers have started without a password, each with a link, and one of these was used.
  if (expiresAt === null && hasPassword) {
    return false;
  }
  const utf8 = new TextEncoder();
  const same = Mac.timingSafeEqual(utf8.encode(yield* hashSecret(secret)), utf8.encode(hash));
  if (!same || (expiresAt !== null && expiresAt <= (yield* Clock.currentTimeMillis))) {
    return false;
  }
  yield* dropSetupLink();
  return true;
});
