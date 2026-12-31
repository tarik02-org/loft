import type { Anchor } from "@loft/ui/anchor";
import { keptHere } from "@loft/ui/kept";
import type { CarryRows } from "@loft/ui/treeView";
import { useEffect, useMemo, useState } from "react";

import { Tree } from "@loft/ui/Tree";
import { useFilesFound } from "@loft/client/files/useFilesFound";
import type { Place } from "@loft/client/files/filePlaces";
import type { FilesShown } from "@loft/client/files/fileRows";

interface FoundProps {
  readonly of: FilesShown;
  readonly query: string;
  /** Whether it is in sight. */
  readonly shown: boolean;
  readonly stateOf: (place: Place) => string | undefined;
  /** All that are chosen, which are none at first. */
  readonly onChosen: (treePaths: ReadonlyArray<string>) => void;
  readonly onCarry: CarryRows;
}

/** The files of all places that fit what is typed, in their folders. */
export function Found({ of, query, shown, stateOf, onChosen, onCarry }: FoundProps) {
  const [folded, onFold] = useState<ReadonlySet<string>>(new Set());
  const [kept] = useState(() => keptHere<Anchor>());
  // The tree folds by an effect, which goes by it.
  const view = useMemo(() => ({ folded, onFold, kept }), [folded, kept]);
  const { files, isLooking, missing } = useFilesFound(of, query, shown, stateOf);
  const labels = of.places.map(({ label }) => label);
  useEffect(() => {
    onChosen([]);
  }, [onChosen]);
  return (
    <>
      {files.length === 0 ? (
        <p className="flex-1 px-4 py-3 text-xs text-muted-foreground">{isLooking ? "" : "No results"}</p>
      ) : (
        <Tree key={labels.join("/")} files={files} order={labels} view={view} onChosen={onChosen} onCarry={onCarry} />
      )}
      {missing.length > 0 && (
        <p className="shrink-0 border-t px-3 py-1.5 text-xs text-muted-foreground">
          Not searched: {missing.map((place) => [place.label, stateOf(place)].filter(Boolean).join(", ")).join("; ")}
        </p>
      )}
    </>
  );
}
