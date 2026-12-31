import type { CredentialRef } from "@loft/domain/Credential";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { ZoneId } from "@loft/domain/Zone";
import { areSame, isIn, namedIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import type { Reason } from "@loft/utils/Reason";
import type * as Effect from "effect/Effect";
import { Button } from "@loft/ui/button";
import { OneOf } from "@loft/ui/fields";
import * as Plural from "@loft/utils/Plural";
import { useState } from "react";
import type { ReactNode } from "react";

import { useChanging } from "../client/change.ts";
import { useEquipment, useProjects } from "../client/known.ts";
import { useCredentialsKit } from "../host/credentialsKit.ts";
import { zonesHint, ZonesChoice } from "./ZonesField.tsx";

interface InPlaceProps<Value> {
  readonly value: Value;
  /** What stands below, for those that are chosen. */
  readonly hint: (chosen: Value) => string;
  readonly save: (value: Value) => Effect.Effect<unknown, Reason>;
}

interface ChangingProps<Value> extends InPlaceProps<Value> {
  readonly isSame: (one: Value, other: Value) => boolean;
  readonly children: (field: {
    readonly value: Value;
    readonly hint: string;
    readonly onChange: (value: Value) => void;
  }) => ReactNode;
}

function Changing<Value>({ value, hint, save, isSame, children }: ChangingProps<Value>) {
  const [chosen, setChosen] = useState(value);
  const saving = useChanging(save);
  return (
    <div className="flex items-end gap-3">
      {/* As high with one line as with two, so that nothing moves as what is lost is said there. */}
      <div className="min-w-0 flex-1 [&_p]:min-h-[2lh]">
        {children({ value: chosen, hint: hint(chosen), onChange: setChosen })}
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={isSame(value, chosen)}
        isBusy={saving.isPending}
        onClick={() => {
          saving.mutate(chosen, { failed: "Couldn't change the zones" });
        }}
      >
        Save
      </Button>
    </div>
  );
}

/** The zones of a connection, in its dialog: which they are, and to change them. Nothing where there is only one. */
export function ZonesInPlace(props: InPlaceProps<Zones>) {
  const { zones } = useCredentialsKit();
  const { value } = props;
  // What was changed elsewhere, or saved here, is what it begins with again.
  const key = [value._tag, ...namedIn(value).toSorted()].join(" ");
  return (
    zones.length > 1 && (
      <Changing key={key} {...props} isSame={areSame}>
        {(field) => <ZonesChoice {...field} />}
      </Changing>
    )
  );
}

/** The same of what is in one zone and never in several. */
export function ZoneInPlace(props: InPlaceProps<ZoneId>) {
  const { zones } = useCredentialsKit();
  return (
    zones.length > 1 && (
      <Changing key={props.value} {...props} isSame={Object.is}>
        {(field) => <OneOf label="Zone" options={zones} {...field} />}
      </Changing>
    )
  );
}

interface AccountZonesProps {
  readonly credential: CredentialRef;
  /** Its row in the settings, by which projects have it. */
  readonly page: SettingsPageId;
  readonly row: string;
}

/** The zones of an account that is signed in with a credential, which are those of that. */
export function AccountZones({ credential: ref, page, row }: AccountZonesProps) {
  const { zones, credentials, moveCredential, CredentialUsers } = useCredentialsKit();
  const { equipmentIn } = useEquipment();
  const projects = useProjects();
  const credential = credentials.find((one) => one.ref === ref);
  if (credential === undefined) {
    return null;
  }
  /** `3 projects of Work lose it.` */
  const lostWith = (chosen: Zones): string | undefined => {
    const lost = zones
      .filter(({ id }) => isIn(credential.zones, id) && !isIn(chosen, id))
      .map(({ id, name }) => ({
        name,
        count: projects.filter(
          // Also those that would take it only on demand.
          (project) => project.zoneId === id && equipmentIn(project, page).some((one) => one.row === row),
        ).length,
      }))
      .filter(({ count }) => count > 0);
    return lost.length === 0
      ? undefined
      : `${lost.map(({ name, count }) => `${Plural.count(count, "project")} of ${name}`).join(" and ")} ${
          lost.length === 1 && lost[0]?.count === 1 ? "loses" : "lose"
        } it.`;
  };
  return (
    <CredentialUsers credential={ref}>
      {(users) => {
        const others = users
          .filter(({ place }) => place.page !== page || place.row !== row)
          .map(({ kind, name }) => `${kind} ${name}`);
        return (
          <ZonesInPlace
            value={credential.zones}
            hint={(chosen) =>
              [
                lostWith(chosen) ?? zonesHint("use", chosen),
                ...(others.length === 0 ? [] : [`This also applies to ${others.join(", ")}.`]),
              ].join(" ")
            }
            save={(chosen) => moveCredential(ref, chosen)}
          />
        );
      }}
    </CredentialUsers>
  );
}
