import { useZones } from "@loft/client/queries/lists";
import type { ZoneId } from "@loft/domain/Zone";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { Menu, MenuItemLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@loft/ui/menu";
import { Tip } from "@loft/ui/Tip";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { CheckIcon, ChevronDownIcon, ShieldIcon } from "lucide-react";
import { useState } from "react";

import { MenuSheet } from "#/components/phone/MenuSheet.tsx";

interface ZonePickerProps {
  readonly value: ZoneId;
  readonly onChange: (id: ZoneId) => void;
}

/** The zone that a new project will be in. With a single one nobody needs to know of it. */
export function ZonePicker({ value, onChange }: ZonePickerProps) {
  const zones = useZones();
  const [isOpen, setIsOpen] = useState(false);
  const isPhone = useIsPhone();
  if (zones.length < 2) {
    return null;
  }
  const name = zones.find(({ id }) => id === value)?.name ?? "";
  const control = { size: "xs" as const, "aria-label": `Zone: ${name}`, className: "min-w-0 max-w-64" };
  const said = (
    <>
      <ShieldIcon className="size-3" />
      <span className="truncate">{name}</span>
      <ChevronDownIcon className="size-3.5" />
    </>
  );
  return isPhone ? (
    <>
      <ComposerControl
        {...control}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen(true);
        }}
      >
        {said}
      </ComposerControl>
      <MenuSheet
        open={isOpen}
        title="Zone"
        entries={zones.map((zone) => ({
          label: zone.name,
          icon: zone.id === value ? CheckIcon : ShieldIcon,
          onSelect: () => {
            onChange(zone.id);
          },
        }))}
        onClose={() => {
          setIsOpen(false);
        }}
      />
    </>
  ) : (
    <Menu>
      <Tip whenCut says={name}>
        <MenuTrigger render={<ComposerControl {...control} />}>{said}</MenuTrigger>
      </Tip>
      <MenuPopup align="start" side="top" className="min-w-44">
        <MenuRadioGroup value={value} onValueChange={onChange}>
          {zones.map((zone) => (
            <MenuRadioItem key={zone.id} value={zone.id} closeOnClick>
              <MenuItemLabel>{zone.name}</MenuItemLabel>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
