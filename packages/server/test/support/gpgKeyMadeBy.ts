import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { say } from "./loft/acting.ts";
import { call, resultOf } from "./plain.ts";

export const EMAIL = "mira@harbour.example";
export const PASSPHRASE = "open sesame";

/**
 * A private key as a real `gpg` exports it, with its public half in `public.asc`. It is made in a home in the test's own
 * folder, which is gone afterwards: never in that of whoever runs the tests.
 */
export const gpgKeyMadeBy = Effect.fnUntraced(function* (
  id: ThreadId,
  cwd: string,
  [sign, open]: readonly [sign: string, open: string],
) {
  const fs = yield* FileSystem.FileSystem;
  const gpg = `gpg --batch --quiet --pinentry-mode loopback --passphrase '${PASSPHRASE}'`;
  const command = [
    `set -e`,
    `export GNUPGHOME=$PWD/made; mkdir -m 700 made`,
    `${gpg} --quick-gen-key 'Mira Lind <${EMAIL}>' ${sign} sign never`,
    `${gpg} --quick-add-key "$(gpg --list-keys --with-colons | awk -F: '/^fpr/{print $10; exit}')" ${open} encr never`,
    `${gpg} --armor --export-secret-keys > secret.asc; gpg --armor --export > public.asc`,
    `gpgconf --kill all; rm -rf made`,
  ].join("\n");
  const result = resultOf(yield* say(id, call("bash", { cwd, command })));
  if (result?.isError !== false) {
    // Or what is missing would look like a key that Loft refuses.
    return yield* Effect.die(new Error(`gpg has made no key: ${result?.text ?? "the command has no result"}`));
  }
  const privateKey = yield* fs.readFileString(`${cwd}/secret.asc`);
  yield* fs.remove(`${cwd}/secret.asc`);
  return privateKey;
});
