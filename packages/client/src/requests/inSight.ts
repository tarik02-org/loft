import type { RequestId } from "@loft/domain/Request";
import { createContext, useCallback, useState } from "react";
import type { Dispatch, SetStateAction } from "react";

/** Whether a card can be answered where it is: `"comes"` is not in sight yet, but on its way there. */
export type Sight = "in" | "comes" | "out";

/** Told by a card in the timeline. With another function it tells it anew. */
type ReportSight = (id: RequestId, sight: Sight) => void;
type Sights = ReadonlyMap<RequestId, Sight>;

export const SightContext = createContext<{
  readonly report: ReportSight;
  /** The one that a key answers. */
  readonly asked: RequestId | undefined;
  /** How much of the end of the timeline lies under the message field, in pixels. */
  readonly under: number;
  /** Whether what comes now was there before, so that it stands where it is to be. */
  readonly isOpening: () => boolean;
  /** Whether the thread is as it was before, and the server has not said yet what has happened since. */
  readonly isKept: boolean;
}>({ report: () => undefined, asked: undefined, under: 0, isOpening: () => false, isKept: false });

const reportTo =
  (setSights: Dispatch<SetStateAction<Sights>>): ReportSight =>
  (id, sight) => {
    setSights((current) => (current.get(id) === sight ? current : new Map([...current, [id, sight]])));
  };

/** Which cards of the timeline a person can answer without scrolling. One that is let go, as it is far away, stays out. */
export function useSight() {
  const [sights, setSights] = useState<Sights>(new Map());
  const [report, setReport] = useState(() => reportTo(setSights));
  /** For who is led to them: nothing is known of where they are until they have said it anew. */
  const lookAgain = useCallback(() => {
    setSights(new Map());
    setReport(() => reportTo(setSights));
  }, []);
  return {
    // In sight until it is known, or the line above the message field would flash.
    sightOf: (id: RequestId): Sight => sights.get(id) ?? "in",
    report,
    lookAgain,
  };
}
