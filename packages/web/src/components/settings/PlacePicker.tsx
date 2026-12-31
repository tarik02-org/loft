import { useZones } from "@loft/client/queries/lists";
import { Button } from "@loft/ui/button";
import { Menu, MenuGroup, MenuItemLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@loft/ui/menu";
import { cn } from "@loft/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, GlobeIcon, ShieldIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { EVERYWHERE } from "#/components/frame/SettingsLink.tsx";
import { useChosenPlace } from "#/components/settings/place.tsx";

const Item = ({ id, name, icon: Icon }: { readonly id: string; readonly name: string; readonly icon: LucideIcon }) => (
  <MenuRadioItem value={id} closeOnClick className="max-md:min-h-11">
    <span className="flex items-center gap-2">
      <Icon aria-hidden className="text-muted-foreground" />
      <MenuItemLabel>{name}</MenuItemLabel>
    </span>
  </MenuRadioItem>
);

/** Says whose settings the page shows, and shows those of another place. */
export function PlacePicker({ of }: { readonly of: string | undefined }) {
  const zones = useZones();
  const navigate = useNavigate();
  const place = useChosenPlace(of);
  const name = place?.name ?? "Everywhere";
  const Icon = place === undefined ? GlobeIcon : ShieldIcon;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            aria-label={`Settings of: ${name}`}
            className={cn("max-w-56 min-w-0 shrink max-md:me-1", place !== undefined && "bg-chosen dark:bg-chosen")}
          />
        }
      >
        <Icon aria-hidden />
        <span className="truncate">{name}</span>
        <ChevronDownIcon aria-hidden className="size-3.5" />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-52 max-md:min-w-60">
        <MenuRadioGroup
          value={place?.id ?? EVERYWHERE}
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
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
