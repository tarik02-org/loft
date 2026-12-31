import type { CredentialRef } from "@loft/domain/Credential";
import type { ZoneId } from "@loft/domain/Zone";
import { isInNone, namedIn, NO_ZONE, onlyIn, zonesInRow } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { Chips, OneOf } from "@loft/ui/fields";
import { useContext, useState } from "react";

import { useCredentialsKit } from "../host/credentialsKit.ts";
import { ZoneHereContext } from "../host/zoneHere.ts";

const HINTS = {
  use: { can: "use it" },
  ask: { can: "ask for it" },
  signIn: { can: "use it", also: "An existing account also keeps the zones it has." },
} as const;
type ZoneUse = keyof typeof HINTS;

/** What threads may do with something, by the zones that it is in. In none it is for what the server does itself. */
export function zonesHint(of: ZoneUse, zones: Zones): string {
  const { can, also }: { readonly can: string; readonly also?: string } = HINTS[of];
  return [
    isInNone(zones) ? "No thread can use it." : `Threads in these zones can ${can}.`,
    ...(also === undefined ? [] : [also]),
  ].join(" ");
}

const NONE: ReadonlyArray<ZoneId> = [];
const KINDS = [
  { id: "All", name: "All zones" },
  { id: "Only", name: "Selected zones" },
] as const;

interface ZonesChoiceProps {
  readonly value: Zones;
  readonly hint: string;
  readonly onChange: (zones: Zones) => void;
}

/** All zones but for some, or only some. */
export function ZonesChoice({ value, hint, onChange }: ZonesChoiceProps) {
  const { zones: known } = useCredentialsKit();
  // Whoever goes from one to the other and back finds what they had named there.
  const [named, setNamed] = useState({ All: NONE, Only: NONE, [value._tag]: namedIn(value) });
  const say = (which: Zones["_tag"], those: ReadonlyArray<ZoneId>) => {
    setNamed({ ...named, [which]: those });
    onChange(which === "All" ? { _tag: which, except: those } : onlyIn(...those));
  };
  return (
    <div className="grid gap-3">
      <OneOf
        label="Zones"
        hint={hint}
        options={KINDS}
        value={value._tag}
        onChange={(which) => {
          say(which, named[which]);
        }}
      />
      <Chips
        label={value._tag === "All" ? "Except" : "Only in"}
        options={known}
        selected={namedIn(value)}
        onChange={(those) => {
          say(value._tag, those);
        }}
      />
    </div>
  );
}

interface ZonesFieldOptions {
  /** What threads of its zones may do with it. */
  readonly of: ZoneUse;
  /** Those that it is in until others are chosen: without them only the one that the page is shown for, or the first. */
  readonly first?: Zones | undefined;
}

/** Of an account that is signed in with a credential, for the line about it in a list. */
export function useZonesOf() {
  const { zones, credentials } = useCredentialsKit();
  return (ref: CredentialRef): ReadonlyArray<string> =>
    credentials.filter((one) => one.ref === ref).flatMap((one) => zonesInRow(one.zones, zones));
}

/** The zone that something new begins with: the one that the page is shown for, or the first. */
export function useFirstZone(): ZoneId | undefined {
  const { zones } = useCredentialsKit();
  return useContext(ZoneHereContext) ?? zones[0]?.id;
}

/** For which zones a thing is, in a form. Nobody is asked where there is only one. */
export function useZonesField({ of, first }: ZonesFieldOptions) {
  const known = useCredentialsKit().zones;
  const firstZone = useFirstZone();
  const [chosen, setChosen] = useState(first);
  const zones = chosen ?? first ?? (firstZone === undefined ? NO_ZONE : onlyIn(firstZone));
  return {
    zones,
    field: known.length > 1 && <ZonesChoice hint={zonesHint(of, zones)} value={zones} onChange={setChosen} />,
  };
}
