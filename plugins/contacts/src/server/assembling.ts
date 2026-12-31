import type { ZoneId } from "@loft/domain/Zone";

import { isBotBy } from "../Contact.ts";
import type { ContactLine, Handle } from "../Contact.ts";
import type { UseRow } from "./store/appeared.ts";
import type { ContactRow } from "./store/contacts.ts";
import type { HandleRow } from "./store/handles.ts";

export interface Kept {
  readonly contacts: ReadonlyArray<ContactRow>;
  /** Those that were met last first. */
  readonly handles: ReadonlyArray<HandleRow>;
  readonly uses: ReadonlyArray<UseRow>;
  /** What services are called, by their IDs. */
  readonly services: ReadonlyMap<string, string>;
}

/** What the person sees, or what a conversation of a zone may know. With `null` it may know of none. */
export type For = "person" | { readonly zoneId: ZoneId | null };

/** In tenths of a use of today, so that a few hours are no difference: then people come before bots. */
const sum = (uses: ReadonlyArray<UseRow>): number =>
  Math.round(uses.reduce((total, { weight }) => total + weight, 0) * 10);

/** What everybody may be called by who hears of them, and not only those who may know their handles. */
const fullNameOf = (handles: ReadonlyArray<HandleRow>): string | undefined =>
  handles.find(({ who }) => who.name !== undefined)?.who.name;

/**
 * Contacts as somebody may see them, those that matter most first.
 *
 * A person is there for all zones, but a handle only for those where it was met: elsewhere nobody hears of it, nor that
 * there is one. Whom the person has never chosen, named or changed is not known elsewhere either, as that they are there
 * tells of the zone that they are from.
 */
export function assembled({ contacts, handles, uses, services }: Kept, to: For): ReadonlyArray<ContactLine> {
  const handlesOf = Map.groupBy(handles, ({ contactId }) => contactId);
  const usesOf = Map.groupBy(uses, ({ contactId }) => contactId);
  const isHere = (zoneId: ZoneId | null) => to === "person" || (zoneId !== null && zoneId === to.zoneId);

  const lines = contacts.flatMap(({ id, name: ownName, note, isMe, isBot, isKept }) => {
    const all = handlesOf.get(id) ?? [];
    const seen = all.filter(({ zoneIds }) => to === "person" || zoneIds.some(isHere));
    const used = usesOf.get(id) ?? [];
    const isUsed = used.some(({ weight }) => weight > 0);
    // A handle tells where somebody is from, and so it is no name for those who may not know it.
    const name =
      ownName ?? (isKept || seen.length > 0 ? fullNameOf(isKept ? all : seen) : undefined) ?? seen[0]?.who.handle;
    if (seen.length === 0 && (!isKept || name === undefined) && to !== "person") {
      return [];
    }
    const line: ContactLine = {
      id,
      name: name ?? null,
      note,
      isMe,
      isBot: isBotBy(isBot, all),
      isOnlySeen: !isUsed && !isKept && !isMe,
      handles: seen.map(({ id: handleId, who, zoneIds }): Handle => ({
        id: handleId,
        who,
        serviceName: services.get(who.service) ?? who.service,
        zoneIds: to === "person" ? zoneIds : zoneIds.filter(isHere),
      })),
    };
    return [
      {
        line,
        here: to === "person" ? 0 : sum(used.filter(({ zoneId }) => isHere(zoneId))),
        anywhere: sum(used),
        at: Math.max(0, ...used.map(({ at }) => at)),
      },
    ];
  });
  return lines
    .toSorted(
      (one, other) =>
        // No number of comments outweighs one word to somebody.
        Number(one.line.isOnlySeen) - Number(other.line.isOnlySeen) ||
        other.here - one.here ||
        other.anywhere - one.anywhere ||
        Number(one.line.isBot) - Number(other.line.isBot) ||
        other.at - one.at ||
        (one.line.name ?? "").localeCompare(other.line.name ?? ""),
    )
    .map(({ line }) => line);
}
