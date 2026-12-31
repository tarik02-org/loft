import * as SshConfig from "@loft/utils/SshConfig";

import type { Host } from "../Host.ts";

// What OpenSSH is told of a way to a host. It reads that alone: with a config of its own (`-F`) it looks neither at what
// the user of this server has, nor at what holds for all of the machine.

/** How it signs in at one. */
export type SigningIn =
  | { readonly _tag: "Key"; readonly socket: string; readonly publicKey: string }
  /** `ASKING` has it, or asks the person. */
  | { readonly _tag: "Password" };

export interface Hop extends Pick<Host, "address" | "name" | "port" | "user"> {
  readonly signingIn: SigningIn;
  /** The one that a person has trusted. Without one, `ssh` shows it to them in the terminal, or takes it for a look. */
  readonly key: string | null;
}

/** The files of a way in its folder. */
export const FILES = { config: "config", known: "known_hosts", ask: "ask", passwords: "passwords" } as const;

/** Beside the folder of a way: the keys that a person has said yes to in the terminal, once all have let Loft in. */
export const agreedIn = (folder: string): string => `${folder}.agreed`;

const signingIn = (how: SigningIn): ReadonlyArray<string> =>
  how._tag === "Key"
    ? [
        `IdentityAgent ${SshConfig.path(how.socket)}`,
        `IdentityFile ${SshConfig.path(how.publicKey)}`,
        "IdentitiesOnly yes",
      ]
    : ["IdentityAgent none", "IdentityFile none", "PubkeyAuthentication no"];

/** Each hop is reached through the one before it. With `isLasting`, the folder goes as soon as all have let Loft in. */
export function configOf(
  folder: string,
  hops: ReadonlyArray<Hop>,
  { isLasting, begins }: { readonly isLasting: boolean; readonly begins?: string | undefined },
): string {
  const isAsked = hops.some(({ key }) => key === null);
  const leave = [
    ...(isAsked
      ? [`mv ${SshConfig.inCommand(`${folder}/${FILES.known}`)} ${SshConfig.inCommand(agreedIn(folder))}`]
      : []),
    `rm -rf ${SshConfig.inCommand(folder)}`,
  ].join("; ");
  const blocks = hops.map(({ name, address, port, user, key, signingIn: how }, at) => {
    const before = hops[at - 1];
    const isLast = at === hops.length - 1;
    return [
      `Host ${name}`,
      ...[
        `HostName ${address}`,
        `Port ${port}`,
        `User ${user}`,
        `HostKeyAlias ${name}`,
        ...signingIn(how),
        ...(key === null ? ["StrictHostKeyChecking ask"] : []),
        ...(before === undefined ? [] : [SshConfig.through(`${folder}/${FILES.config}`, before.name)]),
        // The shell that the person has there, in another folder.
        ...(isLast && begins !== undefined
          ? ["RequestTTY yes", `RemoteCommand cd ${SshConfig.inCommand(begins)} && exec "\${SHELL:-sh}" -l`]
          : []),
        ...(isLast && !isLasting ? ["PermitLocalCommand yes", `LocalCommand ${leave}`] : []),
      ].map((line) => `  ${line}`),
    ].join("\n");
  });
  const all = [
    `UserKnownHostsFile ${SshConfig.path(`${folder}/${FILES.known}`)}`,
    "GlobalKnownHostsFile none",
    "StrictHostKeyChecking yes",
    "UpdateHostKeys no",
    "GSSAPIAuthentication no",
    "HostbasedAuthentication no",
    // Else whoever types `~` in the shell could have this server do something.
    "EscapeChar none",
    "ForwardAgent no",
    "ForwardX11 no",
    "ConnectTimeout 15",
    "ServerAliveInterval 15",
    "LogLevel ERROR",
  ];
  return `${[...blocks, ["Host *", ...all.map((line) => `  ${line}`)].join("\n")].join("\n\n")}\n`;
}

/** The key of one, from such a file. */
export const keyIn = (known: string, name: string): string | undefined =>
  known
    .split("\n")
    .find((line) => line.startsWith(`${name} `))
    ?.slice(name.length + 1)
    .trim();

export const knownHostsOf = (hops: ReadonlyArray<Pick<Hop, "key" | "name">>): string =>
  hops.flatMap(({ name, key }) => (key === null ? [] : [`${name} ${key}\n`])).join("");

/**
 * What ssh runs where it needs an answer. It names the host that asks, and the answer is what this prints: the password of
 * that, once, as a wrong one is no better the second time. All else is asked of the person, in the terminal.
 */
export const ASKING = `#!/bin/sh
case "$1" in
  *[Pp]assword*)
    for file in "\${0%/*}"/${FILES.passwords}/*; do
      case "$1" in
        *"@\${file##*/}'"* | *"@\${file##*/})"*) cat "$file" && rm -f "$file" && exit 0 ;;
      esac
    done
    ;;
esac
exec < /dev/tty || exit 1
printf '%s' "$1" > /dev/tty
case "$1" in
  *"(yes/no"*) IFS= read -r answer ;;
  *)
    stty -echo
    IFS= read -r answer
    stty echo
    printf '\\n' > /dev/tty
    ;;
esac
printf '%s\\n' "$answer"
`;

/** With what `ssh` is started: it asks by `ASKING`, and has commands of the config run by a shell that all know. */
export const environmentOf = (folder: string) =>
  ({ SSH_ASKPASS: `${folder}/${FILES.ask}`, SSH_ASKPASS_REQUIRE: "force", SHELL: "/bin/sh" }) as const;

/** Has a shell on the last host, in a terminal. The folder goes too where nobody was let in. */
export const shellCommand = (folder: string, name: string): string =>
  [
    `folder=${SshConfig.inShell(folder)}`,
    `env ${Object.entries(environmentOf(folder))
      .map(([key, value]) => `${key}=${SshConfig.inShell(value)}`)
      .join(" ")} ssh -F "$folder/${FILES.config}" ${name}`,
    "code=$?",
    'rm -rf "$folder"',
    "exit $code",
  ].join("; ");
