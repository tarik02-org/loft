import { useContext, useState } from "react";
import type { ReactElement } from "react";

import { Button } from "#/base/button.tsx";
import { Fold } from "#/motion/Fold.tsx";
import { useIsSearched } from "#/settings/settingsSearch.tsx";
import { ShownThing } from "#/settings/ShownThing.tsx";

const FIRST = 10;

/** The first of many rows, by their keys, and for the `action` of their section what shows the rest. */
export function useFirstRows(all: ReadonlyArray<ReactElement>) {
  const { id: cameFor, visit } = useContext(ShownThing);
  const [chosen, setChosen] = useState({ isAll: false, visit: -1 });
  // Whoever comes for one of the rest sees it, until they say otherwise.
  const isAll = chosen.isAll || (chosen.visit !== visit && all.slice(FIRST).some(({ key }) => key === cameFor));
  const isSearched = useIsSearched();
  return {
    action: all.length > FIRST && !isSearched && (
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          setChosen({ isAll: !isAll, visit });
        }}
      >
        {isAll ? "Show less" : `Show all ${all.length}`}
      </Button>
    ),
    rows: isSearched ? (
      all
    ) : (
      <>
        {all.slice(0, FIRST)}
        <Fold open={isAll} className="*:not-first:border-t *:border-border/50">
          {all.slice(FIRST)}
        </Fold>
      </>
    ),
  };
}
