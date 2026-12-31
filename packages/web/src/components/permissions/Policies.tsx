import { usePolicies } from "@loft/client/queries/lists";
import { useRemovePolicy } from "@loft/client/queries/policies";
import { linesInWords } from "@loft/client/settings/levelWords";
import { BASICS } from "@loft/domain/Permission";
import { PolicyId } from "@loft/domain/Policy";
import type { Holding, Policy } from "@loft/domain/Policy";
import type { Zone, ZoneId } from "@loft/domain/Zone";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { Things } from "@loft/ui/Things";
import { ShownThing } from "@loft/ui/ShownThing";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { Badge } from "@loft/ui/badge";
import { DialogPresence, ViewDialog } from "@loft/ui/dialogs";
import { CopyIcon, ScrollTextIcon } from "lucide-react";
import { useContext, useState } from "react";

import { LinesShown } from "#/components/permissions/Lines.tsx";
import { PolicyDialog } from "#/components/permissions/PolicyDialog.tsx";
import { usePlaceNames } from "#/components/permissions/usePlaceNames.ts";

/** What holds where nobody says anything, as the first of them. */
export const BASIC_POLICY: Policy = {
  id: PolicyId.make("basics"),
  name: BASICS.by.name,
  lines: BASICS.lines,
  holds: [{ _tag: "Everywhere" }],
};
const isFirst = ({ id }: Policy) => id === BASIC_POLICY.id;

const WIDEST_FIRST = ["Everywhere", "Zone", "Project"] as const;

/** How near a policy is to a zone: 0 for one of its own, more for what holds everywhere; none for one that is not of it. */
const nearness = (policy: Policy, zoneId: ZoneId): number | undefined =>
  isFirst(policy)
    ? 2
    : policy.holds.some(({ _tag }) => _tag === "Everywhere")
      ? 1
      : policy.holds.some((one) => one._tag === "Zone" && one.zoneId === zoneId)
        ? 0
        : undefined;

/** Those that count in a zone, the nearest first, and at the end one that somebody came for or searches. */
function useCountingIn(zoneId: ZoneId | undefined): ReadonlyArray<Policy> {
  const { id: cameFor } = useContext(ShownThing);
  const isSearched = useIsSearched();
  const all = [BASIC_POLICY, ...usePolicies()];
  return zoneId === undefined
    ? all
    : all
        .map((policy) => ({ policy, at: nearness(policy, zoneId) ?? Infinity }))
        .filter(({ policy, at }) => at !== Infinity || isSearched || policy.id === cameFor)
        .toSorted((one, other) => one.at - other.at)
        .map(({ policy }) => policy);
}

interface PoliciesProps {
  readonly part: SettingsPart;
  /** The zone that they are shown for; all there are without it. */
  readonly zone?: Pick<Zone, "id" | "name"> | undefined;
}

/** What holds by itself for all threads of a place. */
export function Policies({ part, zone }: PoliciesProps) {
  const policies = useCountingIn(zone?.id);
  const nameOf = usePlaceNames(policies.flatMap(({ holds }) => holds));
  const isHere = (one: Holding) => one._tag === "Zone" && one.zoneId === zone?.id;
  /** Whether it holds in the zone alone, so that nothing more is to be said of where. */
  const isOnlyHere = ({ holds }: Policy) => holds.length === 1 && holds.some(isHere);
  const whereOf = ({ holds }: Policy) => {
    const [first, ...more] = WIDEST_FIRST.flatMap((tag) => holds.filter(({ _tag }) => _tag === tag)).toSorted(
      // The zone that one looks at before others.
      (one, other) => Number(isHere(other) && one._tag === "Zone") - Number(isHere(one) && other._tag === "Zone"),
    );
    return first === undefined ? "Nowhere" : `${nameOf(first)}${more.length === 0 ? "" : ` and ${more.length} more`}`;
  };
  const remove = useRemovePolicy();
  const [copied, setCopied] = useState<Policy>();
  return (
    <>
      <Things
        {...part}
        empty=""
        things={policies}
        keyOf={({ id }) => id}
        nameOf={({ name }) => name}
        iconOf={() => ScrollTextIcon}
        detail={(policy) =>
          isFirst(policy)
            ? "Allows reading and writing, asks for anything dangerous"
            : policy.lines.length === 0
              ? "No rules yet"
              : linesInWords(policy.lines)
        }
        state={(policy) => !isOnlyHere(policy) && <Badge variant="secondary">{whereOf(policy)}</Badge>}
        opens={(policy) => (isFirst(policy) ? "look" : "change")}
        entries={(policy) => [
          {
            label: "Copy…",
            icon: CopyIcon,
            onSelect: () => {
              setCopied(policy);
            },
          },
        ]}
        dialog={(policy, onClose) =>
          policy !== undefined && isFirst(policy) ? (
            <ViewDialog title={policy.name} onClose={onClose}>
              <LinesShown lines={policy.lines} />
            </ViewDialog>
          ) : (
            <PolicyDialog policy={policy} zoneId={zone?.id} onClose={onClose} />
          )
        }
        isLasting={isFirst}
        removes="Delete"
        warning={(policy) =>
          zone === undefined || isOnlyHere(policy)
            ? "This can't be undone."
            : `It applies to more than ${zone.name}: ${whereOf(policy)}. This can't be undone.`
        }
        onRemove={({ id }) => remove.mutateAsync(id)}
      />
      <DialogPresence>
        {copied === undefined ? undefined : (
          <PolicyDialog
            like={copied}
            zoneId={zone?.id}
            onClose={() => {
              setCopied(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}
