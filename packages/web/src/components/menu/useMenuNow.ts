import { useShortcuts } from "@loft/client/commands/context";
import { shownKeys } from "@loft/client/commands/keys";
import { offerOf } from "@loft/client/commands/offers";
import { appMenusOf, entryOf } from "@loft/client/commands/appMenu";
import type { MenuNow, MenuPlace } from "@loft/client/commands/appMenu";
import type { Offer } from "@loft/plugin/client/Command";

/** Makes the menu of the app as it is at this moment. With `isCovered`, a dialog lies over the page. */
export function useMenuNow() {
  const { commands, changed, kept, platform } = useShortcuts();

  return (place: MenuPlace, isCovered: boolean, zones: MenuNow["zones"] = []) => {
    const offers = new Map<string, Offer>();
    for (const { id } of commands) {
      const offer = offerOf(id, isCovered);
      if (offer !== undefined) {
        offers.set(id, offer);
      }
    }
    const now: MenuNow = {
      commands,
      standingOf: (id) => {
        const offer = offers.get(id);
        return offer && (offer.standing?.() ?? {});
      },
      keyOf: (command) => shownKeys(command, changed, kept, platform)[0],
      zones,
    };
    return {
      menus: appMenusOf(place, now),
      entriesOf: (ids: ReadonlyArray<string>) =>
        commands.filter(({ id }) => ids.includes(id)).map((command) => entryOf(command, now)),
      offers,
    };
  };
}
