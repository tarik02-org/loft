import { Note } from "@loft/ui/notes";
import { useEffect } from "react";

import { useWayIn } from "../client/portals.ts";

interface EnterProps {
  readonly label: string;
  readonly path: string;
}

/** Goes on to a portal, which lets in whoever is signed in here. */
export function Enter(portal: EnterProps) {
  const { data: way, error } = useWayIn(portal);
  useEffect(() => {
    if (way !== undefined) {
      // The way back leads to where the person came from, and not to here.
      window.location.replace(way);
    }
  }, [way]);
  return error === null ? null : (
    <div className="mx-auto max-w-md p-8">
      <Note tone="bad" isFramed role="alert">
        {error.message}
      </Note>
    </div>
  );
}
