import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import { CredentialRef } from "@loft/domain/Credential";
import type { NewValue } from "@loft/domain/Keychain";
import { waitFor } from "@loft/domain/testing/waiting";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { Catalog } from "../../../src/catalog/Catalog.ts";
import { valueOf } from "../../../src/credentials/newValue.ts";
import { EnvironmentConnections } from "../../../src/environments/EnvironmentConnections.ts";
import { keychainHere } from "./machinesHere.ts";
import { folderHere } from "./terminalsHere.ts";

export const SSHD = "/usr/sbin/sshd";

let names = 0;
/** Puts a credential into the keychain, as a person does who enters it. */
export const storedHere = Effect.fnUntraced(function* <Tag extends NewValue["_tag"]>(
  name: string,
  value: Extract<NewValue, { _tag: Tag }>,
) {
  const { keychain } = yield* keychainHere;
  const ref = CredentialRef.make(`loft/${name}-${(names += 1)}`);
  const made = yield* valueOf(ref, value);
  keychain.set(ref, made);
  return { ref, value: made };
});
/** A new key, with its public half as SSH writes it. */
export const newKeyHere = Effect.fnUntraced(function* (name: string) {
  const { ref, value } = yield* storedHere(name, { _tag: "NewSsh" });
  return value._tag === "Ssh" ? { ref, value } : yield* Effect.die(new Error("It is no key of SSH"));
});

/** Runs a script to its end in a folder of the test, and has what it printed. */
export const shHere = Effect.fnUntraced(function* (cwd: string, script: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const command = ChildProcess.make("bash", ["-c", script], { cwd, extendEnv: true });
  const { all, exitCode } = yield* spawner.spawn(command).pipe(ChildProcessUtils.collectAll, Effect.scoped);
  return exitCode === 0 ? all : yield* Effect.die(new Error(`It did not run: ${all}`));
});

/** A key of GPG that signs and opens, made in a folder of the test: never in the home of whoever runs the tests. */
export const newGpgKeyHere = Effect.fnUntraced(function* (cwd: string) {
  const passphrase = "open sesame";
  const gpg = `gpg --batch --quiet --pinentry-mode loopback --passphrase '${passphrase}'`;
  yield* shHere(
    cwd,
    [
      `set -e; export GNUPGHOME=$PWD/made; mkdir -m 700 made`,
      `${gpg} --quick-gen-key 'Mira Lind <mira@harbour.example>' ed25519 sign never`,
      `${gpg} --quick-add-key "$(gpg --list-keys --with-colons | awk -F: '/^fpr/{print $10; exit}')" cv25519 encr never`,
      `${gpg} --armor --export-secret-keys > secret.asc; gpgconf --kill all; rm -rf made`,
    ].join("\n"),
  );
  const privateKey = yield* (yield* FileSystem.FileSystem).readFileString(`${cwd}/secret.asc`);
  return yield* storedHere("gpg", { _tag: "Gpg", privateKey, passphrase });
});

/**
 * This computer again, through an SSH server of the test's own that lets one stored key in, until the scope closes. Its
 * home is a folder of the test, as Pi's daemon is installed there.
 */
export const overSsh = Effect.fnUntraced(function* (settings = "") {
  const fs = yield* FileSystem.FileSystem;
  const connections = yield* EnvironmentConnections;
  const cwd = yield* folderHere;
  const { ref: login, value } = yield* newKeyHere("login");
  // Below those the system gives to outgoing connections.
  const port = 20_000 + Math.floor(Math.random() * 12_000);
  yield* fs.makeDirectory(`${cwd}/home`);
  yield* fs.writeFileString(`${cwd}/authorized`, `${value.publicKey}\n`);
  yield* fs.writeFileString(
    `${cwd}/sshd_config`,
    [
      `Port ${port}`,
      "ListenAddress 127.0.0.1",
      `HostKey ${cwd}/host`,
      `AuthorizedKeysFile ${cwd}/authorized`,
      `PidFile ${cwd}/pid`,
      `SetEnv HOME=${cwd}/home`,
      "StrictModes no",
      "UsePAM no",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      settings,
    ].join("\n"),
  );
  // It is there once its pid file says so.
  const listen = shHere(
    cwd,
    `${SSHD} -f ${cwd}/sshd_config -E ${cwd}/log; for i in $(seq 200); do [ -s pid ] && exit 0; sleep 0.05; done; exit 1`,
  );
  const stop = shHere(
    cwd,
    `[ -e pid ] || exit 0; kill $(cat pid); for i in $(seq 200); do [ -e pid ] || exit 0; sleep 0.05; done; exit 1`,
  );
  /** Ends all connections that there are to it. New ones can be made. */
  const breakOff = shHere(cwd, `kill $(pgrep -P $(cat pid))`);
  /** Gives the machine a key of its own, in place of the one it may have. */
  const makeHostKey = shHere(cwd, `rm -f host host.pub; ssh-keygen -q -t ed25519 -N "" -f host`);
  yield* makeHostKey;
  yield* Effect.acquireRelease(listen, () => Effect.ignore(stop));
  const machine = yield* (yield* Catalog).createEnvironment({
    name: `machine-${(names += 1)}`,
    target: { _tag: "Ssh", host: "127.0.0.1", port, credential: login },
    zones: NO_ZONE,
  });
  const trust = Effect.flatMap(connections.scanHostKey(machine), (key) => connections.trustHostKey(machine, key));
  yield* trust.pipe(Effect.retry(Schedule.spaced("200 millis")), waitFor("the host key of the SSH server"));
  return { machine, cwd, login, port, makeHostKey, listen, stop, breakOff };
});
