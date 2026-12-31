import type { SecretUse, Trouble } from "@loft/domain/Secret";
import type { Zone, ZoneId } from "@loft/domain/Zone";
import { isIn, isInNone } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Duration from "effect/Duration";

import { problemOf } from "../credentials/serviceTokens.ts";
import type { CredentialValue } from "../credentials/value.ts";
import type { CredentialUserHere } from "./users.ts";

/** For so long nobody is told that a new one is not used yet. */
const NEW = Duration.toMillis(Duration.days(7));
const LONG = 90;
/** How long before its end a person hears of one that nobody renews. */
const SOON = Duration.toMillis(Duration.days(7));

const listed = new Intl.ListFormat("en");

/** Whether the server gets another one by itself: only for what a sign-in gave. */
export const isRenewed = (value: CredentialValue): boolean =>
  value._tag === "OAuth" &&
  value.refreshToken !== null &&
  (value.renewal._tag === "Service" ? value.renewal.over === null : value.renewal._tag === "McpServer");

/** What there is to say of the end of something that nobody renews. */
export const ofEnd = (expiresAt: number | null, now: number): ReadonlyArray<Trouble> =>
  expiresAt === null || expiresAt > now + SOON
    ? []
    : expiresAt > now
      ? [{ kind: "ending", text: "It expires within a week, and Loft can't renew it." }]
      : [{ kind: "over", text: "It has expired, and Loft can't renew it." }];

export const ofValue = (value: CredentialValue, now: number): ReadonlyArray<Trouble> => {
  if (value._tag !== "OAuth") {
    return [];
  }
  const text = problemOf(value, now);
  if (text !== undefined) {
    return [{ kind: "over", text }];
  }
  return isRenewed(value) ? [] : ofEnd(value.expiresAt, now);
};

/** Of what is written down with its uses, the latest first. */
export const ofUses = (
  uses: ReadonlyArray<SecretUse>,
  createdAt: number | null,
  hasUsers: boolean,
  now: number,
): ReadonlyArray<Trouble> => {
  const [latest] = uses;
  if (latest === undefined) {
    return hasUsers || (createdAt !== null && createdAt > now - NEW)
      ? []
      : [{ kind: "unused", text: "Nothing uses it, and nothing ever has." }];
  }
  return latest.last < now - Duration.toMillis(Duration.days(LONG))
    ? [{ kind: "idle", text: `It hasn't been used for more than ${LONG} days.` }]
    : [];
};

export const ofRefusals = (users: ReadonlyArray<CredentialUserHere>): ReadonlyArray<Trouble> =>
  users.flatMap(({ kind, name, problem }) =>
    problem === null ? [] : [{ kind: "refused" as const, text: `${kind} ${name}: ${problem}` }],
  );

/** `usedIn` are the zones of threads that it was used for. */
export const ofZones = (
  zones: Zones,
  users: ReadonlyArray<CredentialUserHere>,
  usedIn: ReadonlySet<ZoneId>,
  known: ReadonlyArray<Zone>,
): ReadonlyArray<Trouble> => {
  if (isInNone(zones)) {
    const waiting = users.filter(({ way }) => way === "threads");
    if (waiting.length > 0) {
      const names = listed.format(waiting.map(({ name }) => name));
      return [{ kind: "noZone", text: `It isn't in any zone, so no thread can use ${names}.` }];
    }
    return users.some(({ way }) => way === "server")
      ? []
      : [{ kind: "noZone", text: "It isn't in any zone, so no thread can ask for it." }];
  }
  const needed = new Set([
    ...users.flatMap((user) =>
      known.filter(({ id }) => user.zones !== null && isIn(user.zones, id)).map(({ id }) => id),
    ),
    ...usedIn,
  ]);
  const more = known.filter(({ id }) => isIn(zones, id) && !needed.has(id));
  // Who says all means also those where nothing uses it yet. An account of a plugin is for all zones that its credential
  // is in.
  return zones._tag === "All" || needed.size === 0 || more.length === 0 || users.some(({ way }) => way === "threads")
    ? []
    : [
        {
          kind: "moreZones",
          text: `Threads of ${listed.format(more.map(({ name }) => name))} can also ask for it, but nothing uses it there.`,
        },
      ];
};

export const ofSameValue = (others: ReadonlyArray<string>): ReadonlyArray<Trouble> =>
  others.length === 0 ? [] : [{ kind: "sameValue", text: `It has the same value as ${listed.format(others)}.` }];
