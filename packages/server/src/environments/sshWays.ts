import type * as Environment from "@loft/domain/Environment";
import * as SshConfig from "@loft/utils/SshConfig";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";

import { makeAgentFolder } from "../credentials/SshAgent.ts";
import { unavailable } from "./failures.ts";
import { HOST_KEY_ALIAS } from "./hostKeyAlias.ts";
import { SshIdentities } from "./SshIdentities.ts";

/** What stands in the way of an environment that a plugin says how to reach, whatever the host itself says. */
export const whyNotReached = ({
  host,
  credential,
  hostKey,
  via = [],
}: Omit<Environment.SshTarget, "_tag">):
  | { readonly reason: "Unreachable" | "UnknownHostKey"; readonly detail: string }
  | undefined => {
  const all = [...via, { name: host, credential, hostKey }];
  const byHand = all.find((one) => one.credential === undefined);
  if (byHand !== undefined) {
    // Nobody is there to type as Loft connects.
    return {
      reason: "Unreachable",
      detail: `An environment needs an SSH key for each host on the way, and ${byHand.name} has none in the keychain`,
    };
  }
  const unknown = all.find((one) => one.hostKey === undefined);
  return unknown === undefined
    ? undefined
    : { reason: "UnknownHostKey", detail: `The host key of ${unknown.name} isn't trusted yet` };
};

interface Files {
  readonly configFile: string;
  readonly knownHostsFile: string;
}

const hopName = (at: number) => `loft-hop-${at}`;

/** What `ssh` is told of ways that a plugin says: it reads that alone, and nothing of what the user of this server has. */
export const makeSshWays = Effect.fn("makeSshWays")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const identities = yield* SshIdentities;
  // The sockets of the keys are of this process, so the files that name them are too.
  const folder = yield* makeAgentFolder(fs);
  const written: Array<{ readonly of: unknown; readonly files: Files }> = [];
  let count = 0;
  const write = (file: string, lines: ReadonlyArray<string>) =>
    Effect.orDie(fs.writeFileString(file, `${lines.join("\n")}\n`, { mode: 0o600 }));

  /** The files for a target that follows. They stay as they are for as long as the target does. */
  return Effect.fnUntraced(function* (environment: Environment.Environment, target: Environment.SshTarget) {
    const why = whyNotReached(target);
    if (why !== undefined) {
      return yield* unavailable(environment, why.reason, why.detail);
    }
    const { via = [], hostKey } = target;
    const of = { id: environment.id, via, hostKey };
    const before = written.find((one) => Equal.equals(one.of, of));
    if (before !== undefined) {
      return before.files;
    }
    const own = `${folder}/${(count += 1)}`;
    const files: Files = { configFile: `${own}-config`, knownHostsFile: `${own}-known_hosts` };
    const signIns = yield* Effect.forEach(via, ({ credential }) =>
      credential === undefined ? Effect.undefined : identities.signIn(environment, credential),
    );
    const throughHop = (at: number) =>
      at === 0 ? "ProxyCommand none" : SshConfig.through(files.configFile, hopName(at - 1));
    const blocks = [
      ...via.map(({ host, user, port }, at) => {
        const signIn = signIns[at];
        return [
          `Host ${hopName(at)}`,
          `HostName ${host}`,
          `User ${user}`,
          `Port ${port}`,
          `HostKeyAlias ${hopName(at)}`,
          ...(signIn === undefined
            ? []
            : [
                `IdentityAgent ${SshConfig.path(signIn.identityAgent)}`,
                `IdentityFile ${SshConfig.path(signIn.identityFile)}`,
              ]),
          "BatchMode yes",
          "LogLevel ERROR",
          "ConnectTimeout 15",
          "ServerAliveInterval 15",
          throughHop(at),
        ];
      }),
      [
        "Host *",
        "IdentitiesOnly yes",
        "PreferredAuthentications publickey",
        "StrictHostKeyChecking yes",
        `UserKnownHostsFile ${SshConfig.path(files.knownHostsFile)}`,
        "GlobalKnownHostsFile none",
        "UpdateHostKeys no",
        "ForwardAgent no",
        "ForwardX11 no",
        throughHop(via.length),
      ],
    ];
    const known = [
      ...via.map((hop, at) => `${hopName(at)} ${hop.hostKey}`),
      `${HOST_KEY_ALIAS}${environment.id} ${hostKey}`,
    ];
    yield* write(files.knownHostsFile, known);
    yield* write(
      files.configFile,
      blocks.map((lines) => lines.join("\n  ")),
    );
    written.push({ of, files });
    return files;
  });
});
