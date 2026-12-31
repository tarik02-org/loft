import { rowAt } from "@loft/client/files/filePlaces";
import type { Place, Row } from "@loft/client/files/filePlaces";
import { rowUnder } from "@loft/ui/rowUnder";
import { useRef } from "react";

/** Which rows a menu is for: the one that was pointed at, with those that are chosen. Nothing is drawn anew for either. */
export function useFileSelection(places: ReadonlyArray<Place>) {
  const pointed = useRef<string>(undefined);
  const chosen = useRef<ReadonlyArray<string>>([]);
  const at = (treePath: string | undefined): Row | undefined =>
    treePath === undefined ? undefined : rowAt(places, treePath);
  return {
    /** The row that an event is on. */
    under: (event: Event) => at(rowUnder(event)),
    point: (event: Event) => {
      pointed.current = rowUnder(event);
    },
    choose: (treePaths: ReadonlyArray<string>) => {
      chosen.current = treePaths;
    },
    /** What a menu that opens now is for; nothing beside all rows. */
    target: () => {
      const row = at(pointed.current);
      return row === undefined ? undefined : { row, chosen: chosen.current };
    },
  };
}
