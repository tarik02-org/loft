// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import type { Answer } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import { programHere } from "@loft/domain/testing/programHere";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { EMAIL, gpgKeyMadeBy, PASSPHRASE } from "./support/gpgKeyMadeBy.ts";
import { askedFor, environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, resultOf } from "./support/plain.ts";
import { saveZone } from "./support/saidSettings.ts";

const hasGpg = (await forFile(programHere("gpg"))) !== undefined;

/** An environment, and a key of its zone that a real `gpg` has made. */
const withKey = Effect.fnUntraced(function* (name: string, kinds: readonly [sign: string, open: string]) {
  const { id: zoneId, name: zoneName } = yield* zone;
  const env = yield* environment(zoneId);
  const { cwd } = env;
  const { id } = yield* thread([env]);
  const privateKey = yield* gpgKeyMadeBy(id, cwd, kinds);
  const ref = yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name,
    description: "",
    zones: onlyIn(zoneId),
    value: { _tag: "Gpg", privateKey, passphrase: PASSPHRASE },
  });
  return {
    id,
    cwd,
    ref,
    gpg: (command: string) => call("bash", { cwd, credentials: { KEY: ref }, command }),
    signCommits: saveZone(zoneId, {
      name: zoneName,
      settings: { commits: { name: "Mira Lind", email: EMAIL, key: ref } },
    }),
  };
});

const answering = Effect.fnUntraced(function* (id: ThreadId, text: string, answer: Answer) {
  const before = (yield* settled(id, 0)).at(-1)?.position ?? 0;
  const request = yield* askedFor(id, text);
  yield* (yield* Requests).answer(request.id, answer);
  return { ask: request.ask, result: resultOf(yield* settled(id, before)) };
});
const YES: Answer = { _tag: "Approved" };

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect.each([
    ["Curve25519", ["ed25519", "cv25519"]],
    ["RSA", ["rsa2048", "rsa2048"]],
  ] as const)(
    "signs and opens for `gpg` with a key of %s that stays here, each once somebody allows it",
    ([kind, kinds]) =>
      Effect.gen(function* () {
        const key = yield* withKey(`gpg-${kind.toLowerCase()}`, kinds);
        // Encrypting takes the public key alone, so nobody is asked.
        yield* say(key.id, key.gpg(`echo tide-word | gpg --batch --quiet -r "$KEY" -o sealed.gpg -e`));
        const opened = yield* answering(key.id, key.gpg("gpg --batch --quiet -d sealed.gpg"), YES);
        const signed = yield* answering(
          key.id,
          key.gpg("echo word | gpg --batch --quiet --clearsign > word.asc; LC_ALL=C gpg --verify word.asc 2>&1"),
          YES,
        );
        const declined = yield* answering(key.id, key.gpg("gpg --batch --quiet -d sealed.gpg"), {
          _tag: "Declined",
          note: "Not now",
        });
        expect(opened.ask).toMatchObject({ _tag: "Approval", key: { use: { _tag: "Unseen", does: "open" } } });
        expect(opened.result?.text.trim()).toBe("tide-word");
        expect(signed.ask).toMatchObject({ _tag: "Approval", key: { use: { _tag: "Unseen", does: "sign" } } });
        expect(signed.result?.text).toContain(`Good signature from "Mira Lind <${EMAIL}>"`);
        expect(declined.result?.text).not.toContain("tide-word");
        expect(declined.result?.text).toContain("Not now");
      }),
    { skip: !hasGpg },
  );

  it.effect.skipIf(!hasGpg)("signs commits and tags with it unasked, and nothing else that way", () =>
    Effect.gen(function* () {
      const key = yield* withKey("signs-commits", ["ed25519", "cv25519"]);
      yield* key.signCommits;
      const command = [
        `git init -q repo && cd repo && echo one > one && git add one && git commit -qm "one, 100% ü" && git tag -m first v1`,
        `echo "I owe you all." | "$(git config gpg.program)" --status-fd=2 -bsau X 2> /dev/null || echo refused`,
        `echo "home: \${GNUPGHOME-none}"`,
        `export GNUPGHOME=$PWD/look LC_ALL=C; mkdir -m 700 look; gpg --batch --quiet --import ../public.asc`,
        `git log -1 --format='%G? %GS'; git tag -v v1 2>&1 | grep -o 'Good signature'; gpgconf --kill all`,
      ].join("\n");
      const text = resultOf(yield* say(key.id, call("bash", { cwd: key.cwd, command })))?.text;
      // Good, though nobody has said here that they trust the key.
      expect(text?.trim().split("\n")).toEqual(["refused", "home: none", `U Mira Lind <${EMAIL}>`, "Good signature"]);
    }),
  );
});
