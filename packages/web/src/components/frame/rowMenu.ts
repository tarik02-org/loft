import { areDefault, DEFAULT_ROWS, rowsAsArranged, rowStepped, withPlace } from "@loft/client/finding/sidebarRows";
import type { ArrangedRows, RowPlace } from "@loft/client/finding/sidebarRows";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useState } from "react";

import { useAppRows } from "#/components/frame/appRows.ts";
import type { AppRow } from "#/components/frame/appRows.ts";

const PLACES = [
  ["shown", "Always shown"],
  ["more", "Behind “Show more”"],
  ["hidden", "Hidden"],
] as const satisfies ReadonlyArray<readonly [RowPlace, string]>;

/** What arranges the pages without dragging them. */
export function useRowMenu() {
  const { rows, arrangement, arrange } = useAppRows();
  const [said, setSaid] = useState("");
  const isPhone = useIsPhone();
  // A phone has the pages of the settings only there.
  const hidden = rowsAsArranged(rows, arrangement).hidden.filter(({ _tag }) => !isPhone || _tag === "Page");
  const change = (next: ArrangedRows, { id, title }: AppRow) => {
    const placed = rowsAsArranged(rows, next);
    const own = PLACES.map(([place, label]) => ({ label, at: placed[place].findIndex((one) => one.id === id), place }));
    const now = own.find(({ at }) => at !== -1);
    arrange(next);
    if (now !== undefined) {
      const rank = now.place === "hidden" ? "" : `, ${now.at + 1} of ${placed[now.place].length}`;
      setSaid(`${title}: ${now.label}${rank}`);
    }
  };
  const ofAll = (): ReadonlyArray<MenuEntry> => [
    hidden.length > 0 && {
      label: "Show a hidden page",
      items: hidden.map((row) => ({
        label: row.title,
        icon: row.icon,
        onSelect: () => {
          change(withPlace(arrangement, row, "shown"), row);
        },
      })),
    },
    !areDefault(arrangement) && {
      label: "Reset the pages",
      onSelect: () => {
        arrange(DEFAULT_ROWS);
        setSaid("The pages are as they were at first");
      },
    },
  ];
  return {
    /** For who only hears it: where the last one that was moved is now. */
    said,
    /** Of what is about all of them. */
    ofAll,
    /** Of one that stands among these. */
    ofRow: (row: AppRow, among: ReadonlyArray<string>): ReadonlyArray<MenuEntry> => {
      const step = (label: string, by: 1 | -1): MenuEntry => {
        const next = rowStepped(rows, arrangement, row.id, by, among);
        return {
          label,
          disabled: next === undefined,
          onSelect: () => {
            if (next !== undefined) {
              change(next, row);
            }
          },
        };
      };
      return [
        ...PLACES.map(([place, label]) => ({
          label,
          isChecked: place === (arrangement.places[row.id] ?? row.place),
          onSelect: () => {
            change(withPlace(arrangement, row, place), row);
          },
        })),
        "separator",
        step("Move up", -1),
        step("Move down", 1),
        "separator",
        ...ofAll(),
      ];
    },
  };
}
