import { ButtonDot } from "@loft/ui/ButtonDot";
import {
  Menu,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@loft/ui/menu";
import { Tip } from "@loft/ui/Tip";
import { ChevronDownIcon } from "lucide-react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { useZoneChoice } from "#/components/zones/useZoneChoice.ts";

const WORD = "truncate text-lg font-semibold tracking-tight";
/** No zone has an ID like it. */
const ALL = "";

/** The word at the top of the sidebar. With several zones it says which of them is shown, and shows another one. */
export function ZoneSwitch() {
  const { zones, shown, waitingIn, isAskedElsewhere, show } = useZoneChoice();
  const openSettings = useOpenSettings();
  if (zones.length === 0) {
    return <span className={WORD}>Loft</span>;
  }
  const label = `Zone: ${shown?.name ?? "All"}`;
  return (
    <Menu>
      <Tip whenCut says={shown?.name ?? "Loft"}>
        <MenuTrigger
          aria-label={isAskedElsewhere ? `${label}. An agent needs you in another one` : label}
          className="relative -ms-1.5 flex min-w-0 cursor-pointer items-center gap-1 rounded-(--control-radius) px-1.5 outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-sidebar-row-active"
        >
          <span className={WORD}>{shown?.name ?? "Loft"}</span>
          <ChevronDownIcon aria-hidden className="hidden size-3.5 shrink-0 text-icon-muted @min-[6rem]:block" />
          {isAskedElsewhere && <ButtonDot tone="asks" />}
        </MenuTrigger>
      </Tip>
      <MenuPopup align="start" className="min-w-52">
        <MenuRadioGroup
          value={shown?.id ?? ALL}
          onValueChange={(next: string) => {
            show(zones.find(({ id }) => id === next));
          }}
        >
          <MenuRadioItem value={ALL} closeOnClick>
            <MenuItemLabel>All</MenuItemLabel>
          </MenuRadioItem>
          {zones.map((zone) => {
            const count = waitingIn(zone);
            return (
              <MenuRadioItem
                key={zone.id}
                value={zone.id}
                closeOnClick
                aria-label={count === 0 ? zone.name : `${zone.name}, ${count} waiting for you`}
              >
                <span className="flex items-center gap-2">
                  <MenuItemLabel>{zone.name}</MenuItemLabel>
                  {count > 0 && <MenuItemDetail>{count}</MenuItemDetail>}
                </span>
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuItem
          onClick={() => {
            openSettings("zones");
          }}
        >
          <MenuItemLabel>Zones…</MenuItemLabel>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
