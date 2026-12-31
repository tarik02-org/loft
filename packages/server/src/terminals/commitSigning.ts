import type * as Environment from "@loft/domain/Environment";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as RcMap from "effect/RcMap";

import { CredentialUses } from "../credentials/CredentialUses.ts";
import type { GivenCommits } from "../credentials/given.ts";
import type { Signing } from "../credentials/signing.ts";
import { serveGitSigning } from "../credentials/GpgAgent.ts";
import { serveAgent } from "../credentials/SshAgent.ts";
import type { MaySign } from "../credentials/SshAgent.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { unavailable } from "../environments/failures.ts";
import { KeyForwarding } from "../environments/KeyForwarding.ts";
import SIGN_BY_GPG from "./signByGpg.sh" with { type: "text" };
import SIGN_BY_SSH from "./signBySsh.sh" with { type: "text" };

type Signer = NonNullable<GivenCommits["signer"]>;

/** Commits and tags of the command itself: no other host has a part in it. */
const isCommit = (signing: Signing): boolean =>
  signing._tag === "Signature" && signing.namespace === "git" && signing.via.length === 0;

/** As Git reads settings from the environment of a command, so that no file of anybody is changed. */
export const configEnv = (config: Readonly<Record<string, string>>): Readonly<Record<string, string>> => {
  const all = Object.entries(config);
  return all.length === 0
    ? {}
    : Object.fromEntries([
        ["GIT_CONFIG_COUNT", String(all.length)],
        ...all.flatMap(([key, value], index) => [
          [`GIT_CONFIG_KEY_${index}`, key],
          [`GIT_CONFIG_VALUE_${index}`, value],
        ]),
      ]);
};

/** What Git is told of a folder that is made ready. */
export const signingConfig = (
  folder: string,
  { fingerprint }: Pick<Signer, "fingerprint">,
): Readonly<Record<string, string>> => ({
  ...(fingerprint === undefined
    ? { "gpg.format": "ssh", "gpg.ssh.program": `${folder}/sign`, "user.signingKey": `${folder}/key.pub` }
    : { "gpg.format": "openpgp", "gpg.program": `${folder}/sign`, "user.signingKey": fingerprint }),
  "commit.gpgSign": "true",
  "tag.gpgSign": "true",
});

/** The socket in a folder that is made for signing. */
export const socketIn = (folder: string): string => `${folder}/agent.sock`;

/** With the key itself, as another one may come in its place: that one gets an agent and a folder of its own. */
const nameOf = (environment: Environment.Environment, { ref, publicKey }: Signer) =>
  `${environment.id} ${ref} ${publicKey}`;

/** Has commits signed in environments, by keys that stay here. */
export const makeCommitSigning = Effect.fn("makeCommitSigning")(function* () {
  const files = yield* EnvironmentFiles;
  const programs = yield* EnvironmentPrograms;
  const forwarding = yield* KeyForwarding;
  const uses = yield* CredentialUses;

  /** A folder there with all that Git needs. */
  const makeFolder = Effect.fnUntraced(function* (
    environment: Environment.Environment,
    { publicKey, fingerprint }: Signer,
  ) {
    const signs = fingerprint === undefined ? "ssh-keygen" : "gpg-connect-agent";
    // Git would make no commit at all then.
    if ((yield* programs.printedBy(environment, ["sh", "-c", `command -v ${signs}`])) === undefined) {
      return yield* unavailable(environment, "Unreachable", `commits there cannot be signed without ${signs}`);
    }
    const socket = yield* forwarding.makeSocket(environment);
    const folder = socket.slice(0, socket.lastIndexOf("/"));
    yield* forwarding.write(environment, `${folder}/key.pub`, `${publicKey}\n`);
    yield* forwarding.write(environment, `${folder}/sign`, fingerprint === undefined ? SIGN_BY_SSH : SIGN_BY_GPG);
    yield* files.makeExecutable(environment, [`${folder}/sign`]);
    return folder;
  });
  const serve = (
    environment: Environment.Environment,
    { ref, key, fingerprint }: Signer,
    folder: string,
    maySign: MaySign,
  ) =>
    forwarding.offer(environment, {
      socket: socketIn(folder),
      serve: (path) =>
        fingerprint === undefined
          ? serveAgent(path, Effect.succeed([{ name: ref, key }]), maySign)
          : serveGitSigning(path, { privateKey: key }, maySign(ref, { _tag: "Signature", namespace: "git", via: [] })),
    });

  /** Those that are ready, or were: one that is needed again is made in the same place, where commands look for it. */
  const folders = new Map<string, string>();
  const asked = new Map<string, readonly [Environment.Environment, Signer]>();
  /** One for each key in an environment, as each needs a connection of its own, and most commands never ask it. */
  const shared = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (name: string) {
      const [environment, signer] = yield* Effect.orDie(Effect.fromNullishOr(asked.get(name)));
      const folder = folders.get(name) ?? (yield* makeFolder(environment, signer));
      yield* serve(environment, signer, folder, (_name, signing) =>
        isCommit(signing)
          ? Effect.as(uses.record(signer.ref, { by: "commits", at: environment.name }), true)
          : Effect.succeed(false),
      );
      folders.set(name, folder);
      return folder;
    }),
    idleTimeToLive: Duration.minutes(5),
  });
  return {
    /** Makes a key ready for as long as the scope is open, and answers with the folder to tell Git of. */
    open: Effect.fnUntraced(function* (
      environment: Environment.Environment,
      signer: Signer,
      /** Where a command that runs already looks for it. */
      before: string | null,
      maySign: MaySign,
    ) {
      if (signer.isAsked) {
        const folder = before ?? (yield* makeFolder(environment, signer));
        yield* serve(environment, signer, folder, (name, signing) =>
          isCommit(signing) ? maySign(name, signing) : Effect.succeed(false),
        );
        return folder;
      }
      const name = nameOf(environment, signer);
      asked.set(name, [environment, signer]);
      if (before !== null && !folders.has(name)) {
        folders.set(name, before);
      }
      return yield* RcMap.get(shared, name);
    }),
  };
});
