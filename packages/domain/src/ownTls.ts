import * as Result from "effect/Result";
import * as CommandLine from "effect/process/CommandLine";

// Without a proxy that has a certificate, Loft answers TLS with a key of its own, at the port where it answers HTTP too.
// Nobody vouches for that key. Whoever is to go by it is told its hash, the pin: the one of SHA-256 in Base64, as curl
// takes it.

/** Whether what is said there never leaves this computer. */
export const isThisComputer = (hostname: string): boolean => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);

/** The same address over TLS. Its port is named in any case, as one that is left out would be another. */
export const overTls = (origin: string): string => {
  const { protocol, hostname, port } = new URL(origin);
  return `https://${hostname}:${port || (protocol === "https:" ? 443 : 80)}`;
};

interface Script {
  readonly path: string;
  readonly pin: string | null;
}

/** Prints the script at `path`, on another machine. */
export const scriptDownload = (origin: string, { path, pin }: Script) =>
  pin === null ? `curl -fsSL ${origin}${path}` : `curl -fsSk --pinnedpubkey 'sha256//${pin}' ${overTls(origin)}${path}`;

/** What the program reads of its environment, by its names there. */
export type Variables = Readonly<Record<string, string>>;

/** Runs the shell with these before it. */
export const shellWith = (variables: Variables) =>
  [
    ...Object.entries(variables).map(([name, value]) => `${name}=${Result.getOrThrow(CommandLine.quote(value))}`),
    "sh",
  ].join(" ");

/** What a person runs there, which gets the script and runs it. */
export const scriptCommand = (origin: string, script: Script, variables: Variables = {}) =>
  `${scriptDownload(origin, script)} | ${shellWith(variables)}`;

/** The same in PowerShell, none of whose own commands takes a pin. The curl is the one that comes with Windows. */
export const scriptCommandForWindows = (origin: string, { path, pin }: Script, variables: Variables = {}) => {
  const before = Object.entries(variables)
    .map(([name, value]) => `$env:${name} = ${Result.getOrThrow(CommandLine.quote(value, { format: "powershell" }))}; `)
    .join("");
  return pin === null
    ? `${before}irm ${origin}${path} | iex`
    : `${before}curl.exe -fsSk --pinnedpubkey 'sha256//${pin}' ${overTls(origin)}${path} | Out-String | iex`;
};
