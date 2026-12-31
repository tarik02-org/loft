import { useEffect, useEffectEvent } from "react";

type DockEvent<What> = (listener: (what: What) => void) => { readonly dispose: () => void };

/** Does something at each event of dockview, for as long as the component is there. What is so after one: `useDock`. */
export function useDockEvent<What>(event: DockEvent<What> | undefined, act: (what: What) => void) {
  const actNow = useEffectEvent(act);
  useEffect(() => {
    const subscription = event?.((what) => {
      actNow(what);
    });
    return () => {
      subscription?.dispose();
    };
  }, [event]);
}
