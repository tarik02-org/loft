import { loft } from "@loft/client/connection/rpc";
import { useFollowed } from "@loft/client/queries/followed";
import type { SeenVitals } from "@loft/domain/Vitals";
import { usePageInSight } from "@loft/ui/usePageInSight";

const NONE: ReadonlyMap<string, SeenVitals> = new Map();
const watch = () => loft["environments.vitals"]();

/** How environments do, and what makes them, by their IDs: for as long as somebody looks, as all are measured for that. */
export function useVitals(): ReadonlyMap<string, SeenVitals> {
  const isShown = usePageInSight();
  return (
    useFollowed({
      stream: watch,
      take: (known: ReadonlyMap<string, SeenVitals> | undefined, told) =>
        new Map([...(known ?? NONE), ...told.map((one) => [one.of, one] as const)]),
      isShown,
    }) ?? NONE
  );
}
