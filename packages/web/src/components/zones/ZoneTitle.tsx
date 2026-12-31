import type { Zone } from "@loft/domain/Zone";
import { ButtonDot } from "@loft/ui/ButtonDot";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { CheckIcon, ChevronDownIcon, ShieldIcon } from "lucide-react";
import { useState } from "react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { MenuSheet } from "#/components/phone/MenuSheet.tsx";
import { useZoneChoice } from "#/components/zones/useZoneChoice.ts";

const TITLE = "text-[1.7rem] font-semibold tracking-tight";

/** What stands over the threads of a phone: with several zones the one that is shown, which leads to the others. */
export function ZoneTitle() {
  const { zones, shown, waitingIn, isAskedElsewhere, show } = useZoneChoice();
  const openSettings = useOpenSettings();
  const [isOpen, setIsOpen] = useState(false);
  if (zones.length === 0) {
    return <h1 className={`flex-1 ${TITLE}`}>Threads</h1>;
  }
  const iconOf = (id: string | undefined) => (id === shown?.id ? CheckIcon : ShieldIcon);
  const entryOf = (zone: Zone): MenuEntry => {
    const count = waitingIn(zone);
    return {
      label: zone.name,
      icon: iconOf(zone.id),
      ...(count === 0 ? {} : { detail: `${count} waiting` }),
      onSelect: () => {
        show(zone);
      },
    };
  };
  return (
    <>
      <h1 className="flex min-w-0 flex-1">
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-label={`Threads of: ${shown?.name ?? "all zones"}${isAskedElsewhere ? ". An agent needs you in another zone" : ""}`}
          className="relative flex h-11 min-w-0 cursor-pointer items-center gap-1.5 rounded-(--control-radius) pe-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            setIsOpen(true);
          }}
        >
          <span className={`truncate ${TITLE}`}>{shown?.name ?? "Threads"}</span>
          <ChevronDownIcon aria-hidden className="size-5 shrink-0 text-icon-muted" />
          {isAskedElsewhere && <ButtonDot tone="asks" />}
        </button>
      </h1>
      <MenuSheet
        open={isOpen}
        title="Zones"
        entries={[
          {
            label: "All",
            icon: iconOf(undefined),
            onSelect: () => {
              show(undefined);
            },
          },
          ...zones.map(entryOf),
          "separator",
          {
            label: "Zones…",
            onSelect: () => {
              openSettings("zones");
            },
          },
        ]}
        onClose={() => {
          setIsOpen(false);
        }}
      />
    </>
  );
}
