import * as Plural from "@loft/utils/Plural";

import { hopsTo, USUAL_PORT } from "../Host.ts";
import type { FoundHost, Host } from "../Host.ts";

/** A row of the list: a group, or a host, below the group that it is in. */
export type HostRow =
  | { readonly _tag: "Group"; readonly name: string; readonly hosts: ReadonlyArray<Host> }
  | { readonly _tag: "Host"; readonly host: Host };

const rowOf = (host: Host): HostRow => ({ _tag: "Host", host });

/** Each group with its hosts below it, and then those that are in none. */
export function hostRows(hosts: ReadonlyArray<Host>): ReadonlyArray<HostRow> {
  const groups = Map.groupBy(hosts, ({ group }) => group);
  const named = [...groups].flatMap(([name, all]) => (name === null ? [] : [{ name, all }]));
  return [
    ...named
      .toSorted((one, other) => one.name.localeCompare(other.name))
      .flatMap(({ name, all }) => [[{ _tag: "Group", name, hosts: all } satisfies HostRow], all.map(rowOf)].flat()),
    ...(groups.get(null) ?? []).map(rowOf),
  ];
}

/** `deploy@10.0.4.11`, with a port that is another one than usual. */
export const placeOf = ({ user, address, port }: Pick<FoundHost, "address" | "port" | "user">): string =>
  `${user === null ? "" : `${user}@`}${address}${port === USUAL_PORT ? "" : `:${port}`}`;

/** `through gate → bastion`, or nothing where it is reached directly. */
export const through = (names: ReadonlyArray<string>): string | undefined =>
  names.length === 0 ? undefined : `through ${names.join(" → ")}`;
export const wayTo = (hosts: ReadonlyArray<Host>, host: Pick<Host, "jumpIds">): string | undefined =>
  through(hopsTo(hosts, host).map(({ name }) => name));

/** With what is said of zones, which the page knows. */
export const describeRow = (
  hosts: ReadonlyArray<Host>,
  row: HostRow,
  more: ReadonlyArray<string | undefined> = [],
): string =>
  row._tag === "Group"
    ? Plural.count(row.hosts.length, "host")
    : [placeOf(row.host), wayTo(hosts, row.host), ...more, row.host.about]
        .filter((part) => part !== undefined && part !== "")
        .join(" · ");
