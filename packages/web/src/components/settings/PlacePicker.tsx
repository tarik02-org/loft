import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { usePresets, useZones } from "@loft/client/queries/lists";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import {
  Menu,
  MenuFilter,
  MenuFilterInput,
  MenuGroup,
  MenuItem,
  MenuItemLabel,
  MenuList,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@loft/ui/menu";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, GlobeIcon, LayersIcon, PlusIcon, ShieldIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";

import { EVERYWHERE } from "#/components/frame/SettingsLink.tsx";
import { presetPlace, useChosenPlace, useChosenPreset } from "#/components/settings/place.tsx";
import { PresetDialog } from "#/components/settings/PresetDialog.tsx";

const Item = ({ id, name, icon: Icon }: { readonly id: string; readonly name: string; readonly icon: LucideIcon }) => (
  <MenuRadioItem value={id} label={name} closeOnClick className="max-md:min-h-11">
    <Tip says={name} isBesideList side="left">
      <span className="flex items-center gap-2">
        <Icon aria-hidden className="text-muted-foreground" />
        <MenuItemLabel>{name}</MenuItemLabel>
      </span>
    </Tip>
  </MenuRadioItem>
);

interface PlacePickerProps {
  readonly of: string | undefined;
  readonly presets?: boolean;
}

const MANY = 10;

/** Says whose settings the page shows, and shows those of another place. */
export function PlacePicker({ of, presets: withPresets = false }: PlacePickerProps) {
  const zones = useZones();
  const presets = usePresets();
  const navigate = useNavigate();
  const place = useChosenPlace(of);
  const preset = useChosenPreset(withPresets ? of : undefined);
  const [creating, setCreating] = useState(false);

  const name = preset?.name ?? place?.name ?? "Everywhere";
  const Icon = preset !== undefined ? LayersIcon : place !== undefined ? ShieldIcon : GlobeIcon;
  const chosen = preset === undefined ? (place?.id ?? EVERYWHERE) : presetPlace(preset.id);
  const isLong = 1 + zones.length + (withPresets ? presets.length : 0) > MANY;

  const items = (
    <MenuRadioGroup
      value={chosen}
      onValueChange={(next: string) => {
        void navigate({
          to: ".",
          search: (search) => ({ ...search, row: undefined, place: next === EVERYWHERE ? undefined : next }),
          // One looks at the same page, and goes back to where that was opened from.
          replace: true,
        });
      }}
    >
      <Item id={EVERYWHERE} name="Everywhere" icon={GlobeIcon} />
      <MenuGroup heading="Zones">
        {zones.map((zone) => (
          <Item key={zone.id} {...zone} icon={ShieldIcon} />
        ))}
      </MenuGroup>
      {withPresets && (
        <MenuGroup heading="Presets">
          {presets.map((one) => (
            <Item key={one.id} id={presetPlace(one.id)} name={one.name} icon={LayersIcon} />
          ))}
          <MenuItem className="max-md:min-h-11" onClick={() => setCreating(true)}>
            <PlusIcon aria-hidden />
            New preset…
          </MenuItem>
        </MenuGroup>
      )}
    </MenuRadioGroup>
  );

  const menu = (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            aria-label={`Settings of: ${name}`}
            className={cn(
              "max-w-56 min-w-0 shrink max-md:me-1",
              withPresets && "max-w-[min(14rem,42%)] max-md:gap-1 max-md:px-2",
              chosen !== EVERYWHERE && "bg-chosen dark:bg-chosen",
            )}
          />
        }
      >
        <Icon aria-hidden />
        <span className="truncate">{name}</span>
        <ChevronDownIcon aria-hidden className="size-3.5" />
      </MenuTrigger>
      <MenuPopup align="end" className="w-60">
        {isLong ? (
          <>
            <MenuFilterInput
              aria-label={withPresets ? "Search zones and presets" : "Search zones"}
              placeholder="Search"
            />
            <MenuList className="max-h-[min(24rem,calc(var(--available-height)-4rem))] overflow-y-auto">
              {items}
            </MenuList>
            <MenuPrimitive.Empty className="px-2 py-6 text-center text-sm text-muted-foreground">
              No results
            </MenuPrimitive.Empty>
          </>
        ) : (
          items
        )}
      </MenuPopup>
    </Menu>
  );

  return (
    <>
      {isLong ? <MenuFilter autoHighlight>{menu}</MenuFilter> : menu}
      <DialogPresence>{creating ? <PresetDialog onClose={() => setCreating(false)} /> : undefined}</DialogPresence>
    </>
  );
}
