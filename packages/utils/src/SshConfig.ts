// Values in a config of OpenSSH, where some signs mean something.

/** A text as one word of a shell. */
export const inShell = (text: string): string => `'${text.replaceAll("'", String.raw`'\''`)}'`;

/** A path as a value. */
export const path = (value: string): string => `"${value.replaceAll("%", "%%")}"`;

/** A text as one word within a command that `ssh` has a shell run. */
export const inCommand = (text: string): string => inShell(text).replaceAll("%", "%%");

/** Reaches a host through one that is a block of the same config. `ProxyJump` does not quote the path for the shell. */
export const through = (config: string, name: string): string =>
  `ProxyCommand ssh -F ${inCommand(config)} -W '[%h]:%p' ${name}`;
