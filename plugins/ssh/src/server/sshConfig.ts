import { nameIn } from "@loft/domain/limits";
import { instanceName } from "@loft/plugin/server/Equipment";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { LineType, parse } from "ssh-config";
import type { SSHConfig } from "ssh-config";

import { ADDRESS, HOST_NAME, HostProblem, USER, USUAL_PORT } from "../Host.ts";
import type { FoundHost } from "../Host.ts";

const isName = Schema.is(nameIn(HOST_NAME));
const isAddress = Schema.is(nameIn(ADDRESS));
const isUser = Schema.is(nameIn(USER));

/** The library would look names up for it, while everybody waits. */
const LOOKS_UP = /^[ \t]*CanonicalizeHostname\b.*$/gim;

/** `user@host:port`, or `ssh://user@host:port`. */
const JUMP = /^(?:ssh:\/\/)?(?:(?<user>[^@]+)@)?(?:\[(?<six>[^\]]+)\]|(?<host>[^:]+))(?::(?<port>\d+))?$/;

const asList = (value: string | ReadonlyArray<string> | undefined): ReadonlyArray<string> =>
  value === undefined ? [] : [value].flat();

/** The names that it has blocks for, without patterns. */
const namesIn = (config: SSHConfig): ReadonlyArray<string> => [
  ...new Set(
    config.flatMap((line) =>
      line.type === LineType.DIRECTIVE && /^host$/i.test(line.param)
        ? (typeof line.value === "string" ? [line.value] : line.value.map(({ val }) => val)).filter(
            (name) => !/[*?!]/.test(name),
          )
        : [],
    ),
  ),
];

const whyNotOf = ({ address, user }: Pick<FoundHost, "address" | "user">, command: string | undefined) =>
  command !== undefined && command.toLowerCase() !== "none"
    ? "Is reached by a ProxyCommand"
    : !isAddress(address)
      ? "Its address is not one that Loft can use"
      : user !== null && !isUser(user)
        ? "Its user is not one that Loft can use"
        : null;

const read = (text: string): ReadonlyArray<FoundHost> => {
  const config = parse(text.replaceAll(LOOKS_UP, ""));
  const names = new Map<string, string>();
  for (const alias of namesIn(config)) {
    names.set(alias, isName(alias) ? alias : instanceName(alias, [...names.values()]));
  }
  const found = new Map<string, FoundHost>();
  /** The names of those on the way. The ones that it only names there are hosts too. */
  const jumpsIn = (way: string): ReadonlyArray<string> =>
    way.split(",").map((one) => {
      const part = one.trim();
      const known = names.get(part);
      const { user = null, six, host = six ?? "", port } = JUMP.exec(part)?.groups ?? {};
      const name = known ?? names.get(host) ?? instanceName(host, []);
      if (known === undefined && !names.has(host) && !found.has(name)) {
        const at = { address: host, user };
        found.set(name, {
          ...at,
          name,
          port: port === undefined ? USUAL_PORT : Number(port),
          jumps: [],
          keyFile: null,
          whyNot: whyNotOf(at, undefined),
        });
      }
      return name;
    });
  const own = [...names].map(([alias, name]): FoundHost => {
    // Nothing of it is run.
    const said = config.compute(alias, { ignoreCase: true, matchExec: false });
    const first = (key: string) => asList(said[key])[0];
    const address = (first("hostname") ?? alias).replaceAll("%h", alias).replaceAll("%%", "%");
    const user = first("user") ?? null;
    const way = first("proxyjump");
    const keyFile = first("identityfile");
    return {
      name,
      address,
      port: Number(first("port") ?? USUAL_PORT),
      user,
      jumps: way === undefined || way.toLowerCase() === "none" ? [] : jumpsIn(way),
      keyFile: keyFile === undefined || keyFile.toLowerCase() === "none" ? null : keyFile,
      whyNot: whyNotOf({ address, user }, first("proxycommand")),
    };
  });
  const ownJumps = new Map(own.map(({ name, jumps }) => [name, jumps]));
  /** ssh goes to the first one as its own block says, and to each other one from the one before. */
  const wayOf = (name: string, jumps: ReadonlyArray<string>): ReadonlyArray<string> => {
    const before = ownJumps.get(jumps[0] ?? "") ?? [];
    // In a ring ssh would never arrive.
    const isRing = before.some((one) => one === name || jumps.includes(one));
    return before.length === 0 || isRing ? jumps : wayOf(name, [...before, ...jumps]);
  };
  return [
    ...found.values(),
    ...own.map((host) => Object.assign(host, { jumps: wayOf(host.name, ownJumps.get(host.name) ?? []) })),
  ];
};

/** What hosts a config of OpenSSH has, as `ssh` would reach each. */
export const hostsIn = (text: string): Effect.Effect<ReadonlyArray<FoundHost>, HostProblem> =>
  Effect.try({
    try: () => read(text),
    catch: () => new HostProblem({ detail: "This is no config of ssh" }),
  }).pipe(
    Effect.filterOrFail(
      (found) => found.length > 0,
      () => new HostProblem({ detail: "There is no host in it" }),
    ),
  );
